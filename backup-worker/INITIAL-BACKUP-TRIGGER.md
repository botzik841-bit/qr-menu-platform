# Initial R2 backup trigger

This file documents the gated, one-time Production R2 backup workflow.

The workflow copies Production R2 objects into timestamped snapshots in the dedicated backup bucket and verifies the result. It does not deploy the application Worker or modify Production D1 records. The workflow is invoked only through an explicitly marked commit or an approved manual workflow dispatch.
