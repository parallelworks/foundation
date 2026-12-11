package spa

import (
	"bytes"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
)

// devProxy forwards every request to the Vite dev server. httputil's proxy
// passes WebSocket upgrades through, so Vite's HMR works unchanged.
func devProxy(target *url.URL, opts Options) http.Handler {
	index := opts.rewrite()
	rp := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.SetXForwarded()
			// Vite rejects Host headers it does not know (server.allowedHosts),
			// so it sees its own. The browser's host is in X-Forwarded-Host.
			pr.Out.Host = target.Host
			if index != nil {
				// Index rewrites HTML, which must arrive uncompressed.
				pr.Out.Header.Del("Accept-Encoding")
				// A page is rewritten per request, as into the reader's language, so the
				// dev server can't tell whether the page the client holds is still the
				// one it would get: it is fetched whole. Modules keep their 304s.
				if accepts(pr.In.Header.Get("Accept"), "text/html") {
					pr.Out.Header.Del("If-None-Match")
					pr.Out.Header.Del("If-Modified-Since")
				}
			}
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			http.Error(w, fmt.Sprintf("The Vite dev server at %s is not answering (%v). Start it, or build the web app.", target, err),
				http.StatusBadGateway)
		},
	}
	if index != nil {
		rp.ModifyResponse = func(resp *http.Response) error {
			ct, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
			if ct != "text/html" || resp.Header.Get("Content-Encoding") != "" {
				return nil
			}
			body, err := io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			if err != nil {
				return err
			}
			body = index(resp.Request, body)
			// The dev server's validators are for its page, not the rewritten one,
			// so the client gets none to revalidate it with.
			resp.Header.Del("ETag")
			resp.Header.Del("Last-Modified")
			opts.Locales.vary(resp.Header)
			resp.Body = io.NopCloser(bytes.NewReader(body))
			resp.ContentLength = int64(len(body))
			resp.Header.Set("Content-Length", strconv.Itoa(len(body)))
			return nil
		}
	}
	return rp
}
