# Code-first lesson migration and optional native inspectors

The twenty-five migrated algorithm lessons in Chapters 0–6 use complete, editable Python
programs on their primary routes. The original C/WebAssembly visual workbench is retained for
independent comparison and regression coverage, not embedded or run
automatically on those primary pages.

`content/native-inspectors.json` records the original 25 visual presets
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
Native and Python model dynamics and random generators can differ;
neither implementation is evidence of the other's sampled outcomes.

Chapter 8 remains a simple conceptual visual activity sequence, with direct
links to the real model C source and browser worker. Their settings are
inputs to the model, not Python source. The opening lesson leads immediately to its real Python source and observed output; no visual dashboard is mounted on its primary route. Native Playground and the existing
personal study project/tool continue to use their own actual controllers.
