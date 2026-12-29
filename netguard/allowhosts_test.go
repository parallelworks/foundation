package netguard

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"

	"github.com/parallelworks/foundation/netguard/netguardtest"
)

func TestTransportAllowingHostsDialsOnlyTheApprovedHostPrivately(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	t.Cleanup(server.Close)
	addr := server.Listener.Addr().String()

	conn, err := TransportAllowingHosts("127.0.0.1").DialContext(t.Context(), "tcp", addr)
	if err != nil {
		t.Fatalf("the approved host may be on a private address: %v", err)
	}
	_ = conn.Close()

	conn, err = TransportAllowingHosts("127.0.0.1.").DialContext(t.Context(), "tcp", addr)
	if err != nil {
		t.Fatalf("an approved host written as a fully qualified name is the same host: %v", err)
	}
	_ = conn.Close()

	for name, transport := range map[string]*http.Transport{
		"another host is approved": TransportAllowingHosts("git.internal.example"),
		"nothing is approved":      TransportAllowingHosts(),
	} {
		_, err := transport.DialContext(t.Context(), "tcp", addr)
		if !errors.Is(err, ErrNotPublic) {
			t.Fatalf("%s: dial = %v, want ErrNotPublic", name, err)
		}
	}
}

func TestTrustedHostsIgnoresTrailingDotAndCase(t *testing.T) {
	trusted := trustedHosts([]string{"Git.Internal.Example"})
	for _, host := range []string{"git.internal.example", "git.internal.example.", "GIT.INTERNAL.EXAMPLE."} {
		if !trusted(host) {
			t.Errorf("%q is the approved host", host)
		}
	}
	for _, host := range []string{"", ".", "internal.example", "git.internal.example.evil"} {
		if trusted(host) {
			t.Errorf("%q is not the approved host", host)
		}
	}
	if trustedHosts([]string{"", "."})("") {
		t.Error("an empty approved host trusts nothing")
	}
}

// An approved host may be private, or resolvable only by the proxy, so it is sent without a local lookup.
func TestTransportAllowingHostsSendsApprovedPrivateHostsThroughTheProxy(t *testing.T) {
	_, hits := startForwardProxy(t)
	transport := TransportAllowingHosts("10.0.0.5", "git.internal.example")

	for _, url := range []string{"http://10.0.0.5/", "http://Git.Internal.Example./"} {
		if body, err := get(t, transport, url); err != nil || body != "answered by the proxy" {
			t.Errorf("%s: body %q, err %v; want the proxy to answer", url, body, err)
		}
	}
	if _, err := get(t, transport, "http://10.0.0.6/"); !errors.Is(err, ErrNotPublic) {
		t.Errorf("an unapproved private host: err = %v, want %v", err, ErrNotPublic)
	}
	if n := hits.Load(); n != 2 {
		t.Errorf("proxy received %d requests, want only the 2 for approved hosts", n)
	}
}

func TestTransportAllowingHostsChecksRedirectsThroughTheProxy(t *testing.T) {
	var forwarded atomic.Int32
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "10.0.0.5" {
			forwarded.Add(1)
		}
		http.Redirect(w, r, "http://10.0.0.6/", http.StatusFound)
	}))
	t.Cleanup(proxy.Close)
	netguardtest.SetProxyEnv(t, proxy.URL)

	if _, err := get(t, TransportAllowingHosts("10.0.0.5"), "http://10.0.0.5/"); !errors.Is(err, ErrNotPublic) {
		t.Errorf("redirect from the approved host to another private one: err = %v, want %v", err, ErrNotPublic)
	}
	if n := forwarded.Load(); n != 0 {
		t.Errorf("proxy was asked for the redirect target %d times", n)
	}
}

func TestTransportAllowingHostsTrustsOnlyTheProxyPort(t *testing.T) {
	startProxyRedirectingToItsHost(t)

	body, err := get(t, TransportAllowingHosts("git.internal.example"), "http://git.internal.example/")
	if !errors.Is(err, ErrNotPublic) {
		t.Errorf("redirect off the proxy's port: body %q, err %v; want %v", body, err, ErrNotPublic)
	}
}

func TestGuardTrustsOnlyTheProxyItReturnedForACheckedHost(t *testing.T) {
	proxyAddr, listenerAddr := startProxyRedirectingToItsHost(t)
	guard := GuardAllowingHosts("git.internal.example")
	proxyFor := func(url string) error {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, url, nil)
		if err != nil {
			t.Fatalf("new request %s: %v", url, err)
		}
		_, err = guard.Proxy()(req)
		return err
	}

	if _, err := guard.DialContext(t.Context(), "tcp", proxyAddr); !errors.Is(err, ErrNotPublic) {
		t.Errorf("a private proxy before it was returned: err = %v, want %v", err, ErrNotPublic)
	}
	if err := proxyFor("http://10.0.0.6/"); !errors.Is(err, ErrNotPublic) {
		t.Fatalf("an unapproved private host: err = %v, want %v", err, ErrNotPublic)
	}
	if _, err := guard.DialContext(t.Context(), "tcp", proxyAddr); !errors.Is(err, ErrNotPublic) {
		t.Errorf("a private proxy returned for no request: err = %v, want %v", err, ErrNotPublic)
	}
	if err := proxyFor("http://git.internal.example/"); err != nil {
		t.Fatalf("an approved host: %v", err)
	}
	conn, err := guard.DialContext(t.Context(), "tcp", proxyAddr)
	if err != nil {
		t.Fatalf("the proxy returned for an approved host may be private: %v", err)
	}
	_ = conn.Close()
	if _, err := guard.DialContext(t.Context(), "tcp", listenerAddr); !errors.Is(err, ErrNotPublic) {
		t.Errorf("another port on the proxy's host: err = %v, want %v", err, ErrNotPublic)
	}
}

// Loopback is never sent through the proxy, so a request for the proxy's own address there would reach its trusted dial.
func TestGuardChecksADirectRequestForTheProxysAddress(t *testing.T) {
	_, hits := startForwardProxy(t)
	transport := TransportAllowingHosts("git.internal.example")

	if body, err := get(t, transport, "http://git.internal.example/"); err != nil || body != "answered by the proxy" {
		t.Fatalf("an approved host: body %q, err %v; want the proxy to answer", body, err)
	}
	if _, err := get(t, transport, os.Getenv("HTTP_PROXY")+"/"); !errors.Is(err, ErrNotPublic) {
		t.Errorf("the proxy's own address: err = %v, want %v", err, ErrNotPublic)
	}
	if n := hits.Load(); n != 1 {
		t.Errorf("proxy received %d requests, want only the one for the approved host", n)
	}
}

func TestGuardHasNoProxyFuncWithoutAProxyInTheEnvironment(t *testing.T) {
	netguardtest.SetProxyEnv(t, "")
	if GuardAllowingHosts("git.internal.example").Proxy() != nil || GuardedTransport().Proxy != nil {
		t.Error("a proxy func is set with no proxy in the environment")
	}

	// A redirect to plain http goes through HTTP_PROXY even when HTTPS_PROXY is unset.
	t.Setenv("HTTP_PROXY", "http://proxy.internal.example:3128")
	t.Setenv("http_proxy", "http://proxy.internal.example:3128")
	if GuardAllowingHosts().Proxy() == nil {
		t.Error("Guard.Proxy() is nil with HTTP_PROXY set")
	}
}
