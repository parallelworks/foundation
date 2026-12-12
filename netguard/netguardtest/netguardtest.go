// Package netguardtest sets the environment's HTTP proxy for tests of guarded clients.
package netguardtest

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"
)

// SetProxyEnv sends every request through proxy, exempting none, or clears the proxy when it is "".
func SetProxyEnv(t *testing.T, proxy string) {
	t.Helper()
	for _, name := range []string{"HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy"} {
		t.Setenv(name, proxy)
	}
	t.Setenv("NO_PROXY", "")
	t.Setenv("no_proxy", "")
}

// StartRefusingProxy runs the environment's proxy on a private address. It refuses every request and returns the hosts it was asked for.
func StartRefusingProxy(t *testing.T) (asked func() []string) {
	t.Helper()
	var mu sync.Mutex
	var hosts []string
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hosts = append(hosts, r.Host)
		mu.Unlock()
		w.WriteHeader(http.StatusForbidden)
	}))
	t.Cleanup(proxy.Close)
	SetProxyEnv(t, proxy.URL)
	return func() []string {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(hosts)
	}
}
