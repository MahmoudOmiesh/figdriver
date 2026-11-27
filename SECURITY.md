# Security

Report vulnerabilities privately through [GitHub's private vulnerability reporting](https://github.com/MahmoudOmiesh/figwright/security/advisories/new).

Do not open a public issue for security reports.

The local Chrome DevTools Protocol port (`127.0.0.1:9333`) and full Plugin API access while `figwright browser` is running are intentional parts of the local trust model. Close the browser with `npx figwright browser stop` when finished, or delete `~/.cache/figwright-profile` to log out.
