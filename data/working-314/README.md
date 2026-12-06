# Working 314 TimeTree dataset

This directory contains the UI-ready derived package prepared from the 314 preliminary
eligible candidates in the existing CladoVision source audits.

The exact TimeTree and PhyloPic name matches are source-record matches, not human-confirmed
taxonomic identities or accepted taxonomy-to-phylogeny mappings.

The package preserves the derived hypothesis topology and branch lengths. It does not contain
the original restricted TimeTree raw download. Provider classifications remain separate in
`classifications/`.

Taxon details are split into `taxon-details/<candidate_id>.json` so the browser loads only the
selected candidate's record.
