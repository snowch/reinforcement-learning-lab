# Chapter 1: genuine Gymnasium environments

These original, complete source programs instantiate three standard environments
from **unmodified Gymnasium 0.29.1** through `gym.make`: Taxi-v3, FrozenLake-v1
(4×4 deterministic map), and MountainCar-v0. They call real reset/step APIs;
no observations, rewards or traces are fabricated. They use no renderer,
pygame, cloud execution, or external package installation at runtime. The
environments are benchmarks, not real measured taxi, lake, or vehicle data.

Each draft can run independently. Templates are authoring aids only:

    python examples/chapter-01/generate.py --check
    python examples/chapter-01/generate.py

Optional native run and verification (browser uses pinned executable packages):

    python -m pip install numpy==2.4.3 gymnasium==0.29.1
    python examples/chapter-01/one-delivery-step/starter.py
    python examples/chapter-01/check.py

At declared seed 2, Taxi's observation encodes row, column, passenger and
destination, FrozenLake's deterministic map has sparse goal reward and
natural holes, and the MountainCar momentum rule moves left initially but
reaches its goal within the equal 200-step cap. The reference code does not
teach statistical guarantees from these small examples. The two Gymnasium
stopping flags are independent, including coincident natural termination
and TimeLimit cutoff. No primary lesson uses a custom environment here.
The optional original native C workbench models, if accessed separately, are
different simulations and must not be treated as these benchmark results.
