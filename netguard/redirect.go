package netguard

import (
	"net/http"
	"net/url"
	"strings"

	"golang.org/x/net/publicsuffix"
)

const maxRedirects = 10

// RegistrableDomain is the domain a redirect may stay within: one label above the
// public suffix, so api.example.com and downloads.example.com match but
// example.net does not, and neither do two hosts under co.uk.
func RegistrableDomain(host string) string {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	if d, err := publicsuffix.EffectiveTLDPlusOne(host); err == nil {
		return d
	}
	return host
}

// SameDomainRedirect follows a 30x only within the original registrable domain, never
// down to http, carrying the caller's credential across that hop.
func SameDomainRedirect(original *url.URL) func(*http.Request, []*http.Request) error {
	origin := ""
	if original != nil {
		origin = RegistrableDomain(original.Hostname())
	}
	return func(req *http.Request, via []*http.Request) error {
		if len(via) >= maxRedirects {
			return http.ErrUseLastResponse
		}
		if req.URL.Scheme != "https" {
			return http.ErrUseLastResponse
		}
		if origin == "" || RegistrableDomain(req.URL.Hostname()) != origin {
			return http.ErrUseLastResponse
		}
		carryAuthorization(req, via)
		return nil
	}
}

// carryAuthorization re-attaches the credential Go drops between sibling hosts.
// The domain bound already decided this hop stays inside the provider.
func carryAuthorization(req *http.Request, via []*http.Request) {
	if len(via) == 0 || req.Header.Get("Authorization") != "" {
		return
	}
	if auth := via[0].Header.Get("Authorization"); auth != "" {
		req.Header.Set("Authorization", auth) //nolint:gosec // only on an https hop the domain bound kept within the original registrable domain
	}
}

// SameDomainRedirectFromRequest bounds each redirect by the domain of the request that
// started the chain, for a client that serves more than one of a provider's domains.
func SameDomainRedirectFromRequest() func(*http.Request, []*http.Request) error {
	return func(req *http.Request, via []*http.Request) error {
		// net/http always passes the original request, so this is the caller having
		// invoked the policy directly, where refusing is the safe reading.
		if len(via) == 0 {
			return http.ErrUseLastResponse
		}
		return SameDomainRedirect(via[0].URL)(req, via)
	}
}
