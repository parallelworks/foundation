package netguard

import (
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"sync/atomic"
	"testing"

	"github.com/parallelworks/foundation/netguard/netguardtest"
)

// startForwardProxy runs a proxy that answers every request itself and records the host each one asked for.
func startForwardProxy(t *testing.T) (asked *atomic.Pointer[string], hits *atomic.Int32) {
	t.Helper()
	asked, hits = &atomic.Pointer[string]{}, &atomic.Int32{}
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		host := r.Host
		asked.Store(&host)
		_, _ = w.Write([]byte("answered by the proxy"))
	}))
	t.Cleanup(proxy.Close)
	netguardtest.SetProxyEnv(t, proxy.URL)
	return asked, hits
}

func get(t *testing.T, transport http.RoundTripper, url string) (string, error) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, url, nil)
	if err != nil {
		t.Fatalf("new request %s: %v", url, err)
	}
	resp, err := (&http.Client{Transport: transport}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	return string(body), err
}

func publicResolver(t *testing.T, host string) *net.Resolver {
	t.Helper()
	var queries atomic.Int32
	return startRebindDNS(t, host, net.IPv4(203, 0, 113, 10), net.IPv4(203, 0, 113, 10), &queries)
}

func TestProxyGuardedTransportSendsPublicHostsThroughTheProxy(t *testing.T) {
	asked, _ := startForwardProxy(t)

	body, err := get(t, ProxyGuardedTransport(publicResolver(t, "docs.example.test")), "http://docs.example.test/page")
	if err != nil || body != "answered by the proxy" {
		t.Fatalf("expected the proxy to answer, got body %q, err %v", body, err)
	}
	if host := asked.Load(); host == nil || *host != "docs.example.test" {
		t.Errorf("proxy was asked for %v, want the name docs.example.test", host)
	}
}

func TestProxyGuardedTransportRefusesInternalHostsBeforeTheProxy(t *testing.T) {
	_, hits := startForwardProxy(t)
	var queries atomic.Int32
	resolver := startRebindDNS(t, "internal.example.test", net.IPv4(10, 0, 0, 5), net.IPv4(10, 0, 0, 5), &queries)
	transport := ProxyGuardedTransport(resolver)

	for _, url := range []string{
		"http://internal.example.test/",
		"http://169.254.169.254/latest/meta-data/",
		"http://[::ffff:127.0.0.1]/",
		"http://[64:ff9b::a9fe:a9fe]/",
	} {
		if _, err := get(t, transport, url); !errors.Is(err, ErrNotPublic) {
			t.Errorf("%s: err = %v, want %v", url, err, ErrNotPublic)
		}
	}
	for _, url := range []string{
		"http://unresolvable.example.test/",
		"http://localhost.:9090/",
		"http://LOCALHOST:9090/",
		"http://2130706433/",
		"https://１０．１．２．３/",
	} {
		if body, err := get(t, transport, url); err == nil {
			t.Errorf("%s: fetched %q, want it refused", url, body)
		}
	}
	if n := hits.Load(); n != 0 {
		t.Errorf("proxy received %d requests for internal or unresolvable hosts", n)
	}
}

// startProxyRedirectingToItsHost runs a proxy on localhost that redirects every request to another port there.
func startProxyRedirectingToItsHost(t *testing.T) (proxyAddr, listenerAddr string) {
	t.Helper()
	listener := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("reached the internal listener"))
	}))
	t.Cleanup(listener.Close)
	_, listenerPort, err := net.SplitHostPort(listener.Listener.Addr().String())
	if err != nil {
		t.Fatalf("split listener address: %v", err)
	}
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://localhost:"+listenerPort+"/", http.StatusFound)
	}))
	t.Cleanup(proxy.Close)
	_, proxyPort, err := net.SplitHostPort(proxy.Listener.Addr().String())
	if err != nil {
		t.Fatalf("split proxy address: %v", err)
	}
	netguardtest.SetProxyEnv(t, "http://localhost:"+proxyPort)
	return "localhost:" + proxyPort, "localhost:" + listenerPort
}

// Only the proxy's own address is dialed unguarded, so a redirect to another port on its host is refused.
func TestProxyGuardedTransportTrustsOnlyTheProxyPort(t *testing.T) {
	startProxyRedirectingToItsHost(t)

	body, err := get(t, ProxyGuardedTransport(publicResolver(t, "docs.example.test")), "http://docs.example.test/")
	if !errors.Is(err, ErrNotPublic) {
		t.Errorf("redirect off the proxy's port: body %q, err %v; want %v", body, err, ErrNotPublic)
	}
}

func TestProxyGuardedTransportWithAppliesTheCallersCheck(t *testing.T) {
	_, hits := startForwardProxy(t)
	var queries atomic.Int32
	resolver := startRebindDNS(t, "fake.example.test", net.IPv4(198, 18, 0, 7), net.IPv4(198, 18, 0, 7), &queries)
	allowFakeIPs := func(ip netip.Addr) error {
		if netip.MustParsePrefix("198.18.0.0/15").Contains(ip) {
			return nil
		}
		return RequirePublic(ip)
	}
	transport := ProxyGuardedTransportWith(resolver, allowFakeIPs)

	if body, err := get(t, transport, "http://fake.example.test/"); err != nil || body != "answered by the proxy" {
		t.Errorf("expected the allowed range to go through the proxy, got body %q, err %v", body, err)
	}
	if _, err := get(t, transport, "http://10.0.0.5/"); !errors.Is(err, ErrNotPublic) {
		t.Errorf("10.0.0.5: err = %v, want %v", err, ErrNotPublic)
	}
	if n := hits.Load(); n != 1 {
		t.Errorf("proxy received %d requests, want only the allowed one", n)
	}
}

// A proxy's own address may be private, but the host it is asked for must pass the same check a direct dial would.
func TestGuardedTransportsCheckTheHostTheProxyIsAskedFor(t *testing.T) {
	_, hits := startForwardProxy(t)

	for name, transport := range map[string]*http.Transport{
		"GuardedTransport":       GuardedTransport(),
		"GuardedTransportWith":   GuardedTransportWith(RequirePublic),
		"TransportAllowingHosts": TransportAllowingHosts("git.internal.example"),
	} {
		if body, err := get(t, transport, "http://203.0.113.10/"); err != nil || body != "answered by the proxy" {
			t.Errorf("%s: public host through a loopback proxy: body %q, err %v", name, body, err)
		}
		for _, url := range []string{"http://10.0.0.5/", "http://169.254.169.254/latest/meta-data/"} {
			if _, err := get(t, transport, url); !errors.Is(err, ErrNotPublic) {
				t.Errorf("%s: %s: err = %v, want %v", name, url, err, ErrNotPublic)
			}
		}
	}
	if n := hits.Load(); n != 3 {
		t.Errorf("proxy received %d requests, want only the 3 for the public host", n)
	}
}

func TestGuardedTransportWithAppliesItsCheckToProxiedHosts(t *testing.T) {
	_, hits := startForwardProxy(t)
	errOutside := errors.New("outside the allowed range")
	check := func(ip netip.Addr) error {
		if netip.MustParsePrefix("198.18.0.0/15").Contains(ip) {
			return nil
		}
		return errOutside
	}
	transport := GuardedTransportWith(check)

	if body, err := get(t, transport, "http://198.18.0.1/"); err != nil || body != "answered by the proxy" {
		t.Errorf("an address the check allows: body %q, err %v", body, err)
	}
	if _, err := get(t, transport, "http://203.0.113.10/"); !errors.Is(err, errOutside) {
		t.Errorf("a public address the check refuses: err = %v, want %v", err, errOutside)
	}
	if n := hits.Load(); n != 1 {
		t.Errorf("proxy received %d requests, want only the one the check allows", n)
	}
}
