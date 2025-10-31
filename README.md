# Wormhole Pass
Web app securely and privatly transfer secrets

Based on Magic Wormhole protocol, use web-spake2-js

Currently: Proof-Of-Concept


## Basic commands

1. Run local mailbox server:
`docker compose up -d`
2. Run client A
`node client.js 12-test-123 A`
3. Run client B
`node client.js 12-test-123 B`

Should see hello on B side