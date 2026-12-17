# Security Policy

## Reporting Security Vulnerabilities

**DO NOT report security vulnerabilities in GitHub Issues.** Issues are public.

### How to Report Safely

Report it privately through GitHub: open the repository's **Security** tab and choose **[Report a vulnerability](https://github.com/hvilleg-dev/GrowAgentAI/security/advisories/new)**. Only the maintainers can see the report.

Include:
1. **Title** - Brief vulnerability description
2. **Type** - e.g., "SQL Injection", "XSS", "Authentication Bypass"
3. **Severity** - CRITICAL, HIGH, MEDIUM, LOW
4. **Affected Version** - Which version(s) are vulnerable?
5. **Description** - Detailed explanation
6. **Steps to Reproduce** - How to trigger the vulnerability
7. **Impact** - What could an attacker do?
8. **Proof of Concept** - Code example (if possible)
9. **Suggested Fix** - Your recommended solution (optional)

### Response Timeline

| Severity | Initial Response | Fix Timeline | Disclosure |
|----------|------------------|--------------|-----------|
| CRITICAL | 4 hours | 48 hours | Coordinated |
| HIGH | 24 hours | 1 week | Coordinated |
| MEDIUM | 48 hours | 2 weeks | Coordinated |
| LOW | 72 hours | 1 month | Coordinated |

## Security Guidelines

### For Developers

- Keep dependencies updated: `npm audit fix`
- Use HTTPS only (no HTTP)
- Validate all user inputs
- Use parameterized queries (TypeORM; never build SQL by concatenating user input)
- Hash passwords with scrypt (`backend/src/utils/password.ts`); never store or log them in plain text
- Use JWT for authentication
- Store secrets in environment variables
- Log security events
- Enable CORS carefully
- Add security headers

### For Deployment

- Enable TLS 1.3+
- Use strong SSL certificates
- Configure rate limiting
- Enable Web Application Firewall (WAF)
- Regular security scanning
- Keep OS patched
- Monitor for intrusions
- Backup encryption enabled
- Regular penetration testing

### For Users

- Keep GrowAgentAI updated
- Use strong passwords
- Enable 2FA if available
- Don't share API keys
- Report suspicious activity
- Keep devices secure

## Known Vulnerabilities

Check our [Security Advisories](https://github.com/hvilleg-dev/GrowAgentAI/security/advisories).

## Security Features

### Built-in Security

- ✅ TLS/SSL encryption (HTTPS, terminated by the reverse proxy)
- ✅ JWT authentication (24-hour session tokens; a mandatory strong `JWT_SECRET` in production)
- ✅ Salted scrypt password hashing
- ✅ Optional two-factor authentication (TOTP) with a short-lived, single-purpose login token
- ✅ Parameterized database queries (TypeORM)
- ✅ CORS allow-list
- ✅ Rate limiting on registration, login, two-factor verification and password change, plus request budgets per IP and per user and a stricter one for chat messages
- ✅ Secure headers (Helmet)
- ⚠️ Input validation: present on authentication routes, not yet applied everywhere
- ✅ Ownership checks: a user can only read or change their own sessions, chats and goals (covered by automated tests)
- ✅ Personal-data export and account deletion (authenticated and rate-limited; deletion asks for the current password and, with 2FA on, a code)
- ✅ Emotional-safety protocol: pattern layer plus classifier, predefined replies with local help lines, fail-safe if the classifier is down
- ✅ Minimum age 16; users aged 16–17 must declare their guardian's authorization
- ❌ Not implemented yet: audit logging

### Third-Party Scanning

- Dependency audit of production dependencies (`pnpm audit`, GitHub Actions: `.github/workflows/security-scan.yml`)
- Secret scanning of the git history (TruffleHog, same workflow)
- Not in place yet: static code analysis, container scanning, independent penetration tests

## Compliance

### Standards

This project is **not certified or audited** against any standard. The implementation follows
OWASP guidance, and the gaps are tracked openly.

- ⚠️ GDPR / CCPA: **not yet compliant.** There is no personal-data export or deletion endpoint, no consent
  flow and no data-processing documentation. Do not operate it for users in these jurisdictions without them.
- ⚠️ OWASP Top 10: partially addressed (see Security Features above).

### Certifications (Planned)

- SOC 2 Type II (2026)
- ISO 27001 (2026)
- HIPAA (for healthcare deployments)

## Security Updates

We provide security updates for:
- Current version: All fixes
- Previous version: Critical only
- Older versions: No support

Upgrade timeline: CRITICAL = 48 hours

## Bug Bounty Program

(Coming soon) - Financially reward security researchers


## Contact

- **Private report:** [Report a vulnerability](https://github.com/hvilleg-dev/GrowAgentAI/security/advisories/new)
- **GPG Key:** Available on request
- **Disclosure Policy:** [Coordinated Disclosure](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerability_Disclosure_Cheat_Sheet.html)

---

[Code of Conduct](CODE_OF_CONDUCT.md) | [Contributing](CONTRIBUTING.md) | [Compliance](docs/10_COMPLIANCE.md)
