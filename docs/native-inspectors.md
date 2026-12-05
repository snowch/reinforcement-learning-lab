# Code-first lesson migration and optional native inspectors

The sixteen migrated algorithm lessons in Chapters 3–6 use complete, editable Python
programs on their primary routes. The original C/WebAssembly visual workbench is retained for
independent comparison and regression coverage, not embedded or run
automatically on those primary pages.

`content/native-inspectors.json` records the original 16 visual presets
from main commit `fb76ba38d1de7f04045aac7f193f9cf80a9a2ed7`. The static
generator validates each preset and emits `/inspectors/<original-lesson-id>/`
only for a lesson that has become code-first. The optional index is
`/inspectors/`; each corresponding lesson links to its inspector after the
main activity. The generated course manifest lists the actual inspector
routes and presets. The original lesson IDs and primary routes remain stable.

The inspector passes the original lesson ID to the unchanged native
workbench controller, so its versioned configuration storage key remains
the same as before migration. Python source drafts have a separate
`rl-lab:v1:python:<lesson-id>` key and the explanation note retains the
original key. The inspector does not mount a second note or Python editor.
Different native/Python random generators may produce different traces;
neither implementation is evidence of the other's sampled outcomes.

Chapters 0–2 and 8 remain simple conceptual visual activities, with direct
links to the real model C source and browser worker. Their settings are
inputs to the model, not Python source. Native Playground and the existing
personal study project/tool continue to use their own actual controllers.
