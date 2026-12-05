# Third-party runtime software

This staged runtime does not set a license for the original RL course.

- Pyodide **314.0.2**, MPL-2.0, unmodified official npm distribution
  (https://github.com/pyodide/pyodide/tree/314.0.2). See licenses/pyodide.txt.
  Its distribution includes CPython 3.14.2 (PSF; licenses/cpython.txt,
  https://github.com/python/cpython/tree/v3.14.2) and Emscripten 5.0.3
  (MIT/NCSA; licenses/emscripten.txt,
  https://github.com/emscripten-core/emscripten/tree/5.0.3).
- The distributed Pyodide wheels and their dependencies are recorded in the
  upstream pyodide-lock.json and staged runtime-manifest.json. Their notices
  remain inside the upstream archives; sources/build recipes:
  https://github.com/pyodide/pyodide-recipes.
- PyTorch **2.13.0+pyodide314.0.2.r7**, original upstream source:
  https://github.com/pytorch/pytorch/tree/cf30153c4c131c8164ee7798e5022d810682e2cb
  (BSD-3-Clause; licenses/pytorch.txt). This is an experimental independently
  built Pyodide wheel, not a general official PyTorch browser distribution.
  Build source and patches (MIT): https://github.com/mmtftr/pyodide-pytorch/tree/c87b392618b0ae88be444fddd06b07f28a368018
  (licenses/torch-build.txt). Release:
  https://github.com/mmtftr/pyodide-pytorch/releases/tag/torch-2.13.0-pyodide-314.0.2-r7
  The unmodified wheel retains its bundled license and third-party notices.
- Gymnasium **0.29.1**, MIT, https://pypi.org/project/gymnasium/0.29.1/
  and https://github.com/Farama-Foundation/Gymnasium. Unmodified pure-Python
  wheel retaining license. Newer 1.4.0 was tested but fails import in this
  Pyodide release due to eager unavailable multiprocessing imports.
- Stable-Baselines3 **2.9.2**, MIT,
  https://pypi.org/project/stable-baselines3/2.9.2/
  and https://github.com/DLR-RM/stable-baselines3. Unmodified pure-Python
  wheel retaining its LICENSE and NOTICE.
- Farama Notifications **0.0.6**, upstream source and license retained in the
  wheel, https://pypi.org/project/farama-notifications/0.0.6/.
- Filelock **3.32.0**, MIT, https://pypi.org/project/filelock/3.32.0/.
  Unmodified wheel retaining license.
- Cloudpickle **3.1.2** is from the pinned official Pyodide package lock,
  with its upstream notices retained.

The custom assets' exact URLs and SHA-256 hashes are in assets.json in
the repository; the generated runtime-manifest.json lists actual staged
bytes, hashes and provenance. No wheel is modified to simulate unsupported
process/GPU APIs. Third-party licenses only apply to their components.
