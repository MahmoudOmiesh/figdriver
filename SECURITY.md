# Security

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/MahmoudOmiesh/figwright/security/advisories/new) instead of opening a public issue.

The loopback Chrome DevTools Protocol port (`127.0.0.1:9333`) and full Plugin API access while `figwright browser` runs are intentional parts of the local trust model. Close the browser with `npx figwright browser stop` when finished, or remove `~/.cache/figwright-profile` to log out.
