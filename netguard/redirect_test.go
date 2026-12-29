package netguard

import (
	"errors"
	"net/http"
	"net/url"
	"testing"
)

func TestSameDomainRedirect(t *testing.T) {
	tests := []struct {
		name   string
		from   string
		to     string
		follow bool
	}{
		{"a sibling host of the same domain", "https://api.example.com/x", "https://downloads.example.com/y", true},
		{"same host", "https://git.example.com/a", "https://git.example.com/b", true},
		{"subdomain of the same registrable domain", "https://git.example.com/a", "https://cdn.git.example.com/b", true},
		{"a sibling under a two-label public suffix", "https://shop.example.co.uk/a", "https://cdn.example.co.uk/b", true},
		{"a different domain entirely", "https://api.example.com/x", "https://evil.example.net/y", false},
		{"a lookalike suffix", "https://api.example.com/x", "https://example.com.evil.net/y", false},
		{"another domain under a two-label public suffix", "https://shop.example.co.uk/a", "https://evil.co.uk/b", false},
		{"downgrade to http", "https://api.example.com/x", "http://api.example.com/y", false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			from, err := url.Parse(tc.from)
			if err != nil {
				t.Fatal(err)
			}
			to, err := url.Parse(tc.to)
			if err != nil {
				t.Fatal(err)
			}
			err = SameDomainRedirect(from)(&http.Request{URL: to, Header: http.Header{}}, nil)
			if tc.follow && err != nil {
				t.Fatalf("expected the redirect to be followed, got %v", err)
			}
			if !tc.follow && err == nil {
				t.Fatal("expected the redirect to be refused")
			}
		})
	}
}

func TestSameDomainRedirectStopsALoop(t *testing.T) {
	from, _ := url.Parse("https://api.example.com/x")
	to, _ := url.Parse("https://api.example.com/y")
	via := make([]*http.Request, maxRedirects)
	if err := SameDomainRedirect(from)(&http.Request{URL: to, Header: http.Header{}}, via); err == nil {
		t.Fatal("expected the hop limit to stop the chain")
	}
}

func TestSameDomainRedirectCarriesAuthorization(t *testing.T) {
	// Go drops Authorization between sibling hosts; within one registrable
	// domain the credential is the same service's, so it is carried.
	from, _ := url.Parse("https://api.example.com/x")
	to, _ := url.Parse("https://downloads.example.com/y")
	first := &http.Request{URL: from, Header: http.Header{}}
	first.Header.Set("Authorization", "Bearer tok")
	next := &http.Request{URL: to, Header: http.Header{}}

	if err := SameDomainRedirect(from)(next, []*http.Request{first}); err != nil {
		t.Fatalf("expected the redirect to be followed, got %v", err)
	}
	if got := next.Header.Get("Authorization"); got != "Bearer tok" {
		t.Fatalf("Authorization not carried across the sibling hop: %q", got)
	}
}

func TestSameDomainRedirectDoesNotLeakAuthorizationOffDomain(t *testing.T) {
	from, _ := url.Parse("https://api.example.com/x")
	to, _ := url.Parse("https://evil.example.net/y")
	first := &http.Request{URL: from, Header: http.Header{}}
	first.Header.Set("Authorization", "Bearer tok")
	next := &http.Request{URL: to, Header: http.Header{}}

	if err := SameDomainRedirect(from)(next, []*http.Request{first}); err == nil {
		t.Fatal("expected the redirect to be refused")
	}
	if got := next.Header.Get("Authorization"); got != "" {
		t.Fatalf("Authorization must not be set on a refused hop: %q", got)
	}
}

func TestRegistrableDomain(t *testing.T) {
	// An IP literal has no registrable domain; two addresses must never collapse to
	// a shared suffix, which would let one stand in for the other.
	cases := map[string]string{
		"api.example.com":    "example.com",
		"example.com":        "example.com",
		"API.Example.com":    "example.com",
		"api.example.com.":   "example.com",
		"shop.example.co.uk": "example.co.uk",
		"10.0.0.5":           "10.0.0.5",
		"":                   "",
	}
	for in, want := range cases {
		if got := RegistrableDomain(in); got != want {
			t.Errorf("RegistrableDomain(%q) = %q, want %q", in, got, want)
		}
	}
	if RegistrableDomain("10.0.0.5") == RegistrableDomain("10.99.0.5") {
		t.Fatal("two unrelated IP literals share a domain")
	}
}

func TestSameDomainRedirectFromRequestUsesTheFirstHop(t *testing.T) {
	// A client that serves both an API and a content host on another domain
	// bounds each chain by the request that started it, not one fixed origin.
	content, _ := url.Parse("https://raw.example-content.net/o/r/main/f")
	same, _ := url.Parse("https://raw.example-content.net/o/r/other/f")
	off, _ := url.Parse("https://api.example.com/x")

	policy := SameDomainRedirectFromRequest()
	first := &http.Request{URL: content, Header: http.Header{}}
	if err := policy(&http.Request{URL: same, Header: http.Header{}}, []*http.Request{first}); err != nil {
		t.Fatalf("a content-host redirect to itself must follow, got %v", err)
	}
	if err := policy(&http.Request{URL: off, Header: http.Header{}}, []*http.Request{first}); err == nil {
		t.Fatal("a redirect from the content host to the API's domain must be refused")
	}
}

// net/http never calls a policy without the original request, so this only happens
// when a caller invokes one directly, and follow-anything is the wrong default.
func TestSameDomainRedirectFromRequestRefusesWithoutAnOriginalRequest(t *testing.T) {
	to, _ := url.Parse("https://evil.example/")
	err := SameDomainRedirectFromRequest()(&http.Request{URL: to, Header: http.Header{}}, nil)
	if !errors.Is(err, http.ErrUseLastResponse) {
		t.Fatalf("policy with no via = %v, want it to refuse", err)
	}
}
