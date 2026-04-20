# Proxy Profiles Manager (Firefox)

Simple Firefox extension for proxy management:
- enable/disable proxy;
- add/edit/delete proxy profiles;
- select active profile.

## Proxy input format
- `host:port` or `host:port:user:pass`
- Example auth: `140.233.186.33:46014:263D7UJX:WA7L9D3Y`
- Example no-auth: `140.233.186.33:46014`
- Protocol is selected separately: `http` or `socks5`
- You can set custom profile name

## Run in Firefox
1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on...**
3. Select `manifest.json` from this folder

## Notes
- Profiles are stored in `browser.storage.local`.
- Proxy routing is implemented through `proxy.onRequest`.
- SOCKS5 auth (`username/password`) is sent through `proxy.ProxyInfo.username/password`.
- HTTP auth is sent through `proxyAuthorizationHeader` with fallback to `webRequest.onAuthRequired`.
