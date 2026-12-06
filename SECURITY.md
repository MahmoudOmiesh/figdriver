# Security

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/MahmoudOmiesh/figdriver/security/advisories/new) instead of opening a public issue.

The loopback Chrome DevTools Protocol port (`127.0.0.1:9333`) and full Plugin API access while `figdriver browser` runs are intentional parts of the local trust model. Close the browser with `npx figdriver browser stop` when finished, or remove `~/.cache/figdriver-profile` to log out.
