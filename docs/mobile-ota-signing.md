# Android OTA signing cutover

Keep the cutover on hold until all the checks below have evidence. The existing
production check covers routing. It can pass without signing settings.

Run `node --test scripts/mobile-ota-signing.test.mjs` to exercise the proposed
preflight with synthetic Expo settings. The fixture reads no certificate or
credentials. Its path and key ID are examples.

1. Record each installed build's source commit, project, channel, embedded
   runtime fingerprint and trust certificate, if any. Pin unsigned installations
   to their last known good update. An OTA cannot add native verification to them.
2. Assign a signing owner and approve storage, rotation and revocation procedures.
   Keep the private key in a restricted signing service or protected CI secret.
   Pin the public certificate digest and key ID independently of the app config.
3. Before enabling publication, wire `checkSigningConfig(resolvedConfig, policy)`
   from [the preflight](../scripts/mobile-ota-signing.mjs) into the build and
   publish checks. Supply the approved certificate path and key ID as
   `policy.certificate` and `policy.keyid`. Also verify the actual certificate
   digest and the signer's output. A matching path cannot establish trust.
4. Ship a new native build with the approved public certificate and metadata.
   Read the fingerprint from the built AAB and confirm that old installations
   cannot receive updates targeting the new runtime. Repeat this step when
   replacing the trust certificate.
5. Verify a signed manifest against the embedded certificate and record its
   digest, source commit, project, channel and runtime. On the new build, test
   both cold start and resume. Accept the valid update and reject unsigned,
   tampered and wrong-key updates. Confirm the last verified or embedded bundle
   still starts after rejection.

Stop publication on any missing evidence or suspected key compromise. Restore
only a verified update for the same runtime. If trust cannot be established,
revoke signing access and distribute a corrected native build. See the
[mobile update procedure](../apps/mobile/UPDATES.md) for existing release controls.
