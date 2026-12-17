# Agent development guidance

- Maintain one shared CrowLLM core and thin Pi/OMP adapters. Reuse existing modules rather than creating competing implementations or projects.
- Read SPEC.md and the existing tests before changing behavior. Add regression coverage before fixing defects.
- Preserve exact model identity, authoritative availability and pricing, and field-level metadata provenance. Never invent billing rates or silently substitute models.
- Keep host-specific behavior in adapters and reuse native host transport and UI.
- Run shared contracts and isolated native-host tests before claiming compatibility. Do not suppress failures or use live credentials in fixtures.
- Keep README.md user-facing; document architectural decisions in SPEC.md.
