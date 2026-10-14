---
id: doc/accounts-and-sessions
title: Accounts, sign-in, and sessions
kind: doc
synthetic: true
---

# Accounts, sign-in, and sessions

Users sign in with email and password or with Google single sign-on. Sessions last 14 days and are renewed while the user is active.

## Password reset

Password reset links expire after one hour and can be used once.

## Troubleshooting sign-in

If a user is signed out immediately after signing in, check that their device clock is correct; session validation tolerates up to five minutes of clock difference. Browser extensions that block cookies also prevent sign-in.
