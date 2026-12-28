# Public bug report review (#437)

Both title and body are scanned before preview and again after edits. Each
replacement contributes to the count under its existing category.

| Category | What is masked |
| --- | --- |
| Headers and secrets | Authorization, cookies, credential assignments, private key blocks and URL credentials |
| Tokens | GitHub, OpenAI, AWS access key IDs, bearer tokens, Slack, Google API keys, Stripe, three-part JWTs and alphanumeric strings of 32 or more characters |
| Hosts | Public and private IPv4 and IPv6, localhost, local network names, Tailscale names and explicit host or device fields |
| Personal information | Home paths, email, phone numbers, identity numbers and payment card numbers that pass the checksum |
| Mentions | An invisible separator prevents notifications |

Ordinary website addresses and device names in free text may remain. They
can help identify the affected service but can also identify a person or
organization. Check the full preview and remove private details before
submitting. Review screenshots separately. No attachment is scanned here.
