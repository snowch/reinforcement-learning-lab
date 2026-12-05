"""Original tiny two-decision energy task for qualifying RL packages."""
import sys
import json
import time
import numpy as np
import gymnasium as gym
import torch
import stable_baselines3 as sb3
from stable_baselines3 import DQN, PPO
from stable_baselines3.common.env_checker import check_env

LATER_REWARD = 4.0

class EnergySlots(gym.Env):
    """Fictional service opportunity; no physical device or actual measurements."""
    def __init__(self):
        self.action_space = gym.spaces.Discrete(2)
        self.observation_space = gym.spaces.Box(0.0, 1.0, (2,), dtype=np.float32)
        self.slot = 0
        self.energy = 1
    def observation(self):
        return np.array([self.slot / 2, self.energy], dtype=np.float32)
    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        self.slot = 0
        self.energy = 1
        return self.observation(), {}
    def step(self, action):
        if self.slot >= 2:
            raise RuntimeError("Reset after completion.")
        reward = 0.0
        if action == 0 and self.energy:
            reward = 1.0 if self.slot == 0 else LATER_REWARD
            self.energy = 0
        self.slot += 1
        return self.observation(), reward, self.slot == 2, False, {}

def evaluate(model, seeds):
    rows = []
    for seed in seeds:
        env = EnergySlots()
        observation, _ = env.reset(seed=seed)
        trace = []
        done = False
        while not done:
            action, _ = model.predict(observation, deterministic=True)
            observation, reward, terminal, cutoff, _ = env.step(int(action))
            trace.append({"action": int(action), "reward": reward, "terminal": terminal, "cutoff": cutoff})
            done = terminal or cutoff
        rows.append({"seed": seed, "trace": trace, "return": sum(t["reward"] for t in trace)})
        env.close()
    return rows

print("VERSIONS", sys.version, np.__version__, gym.__version__, torch.__version__, sb3.__version__)
print("TORCH DEVICE", torch.cuda.is_available())
check_env(EnergySlots(), warn=True)
print("GYM CHECK PASS")
probe = EnergySlots(); probe.reset(seed=9); probe.step(1)
print("EDIT_PROBE", probe.step(0)[1])
probe.close()
results = {}
for kind, model_class, config in (
    ("DQN", DQN, dict(buffer_size=128, learning_starts=8, batch_size=8, train_freq=4,
                      gradient_steps=1, target_update_interval=16, exploration_fraction=.25,
                      learning_rate=.003, policy_kwargs={"net_arch":[8]})),
    ("PPO", PPO, dict(n_steps=16,batch_size=8,n_epochs=2,
                      learning_rate=.003,policy_kwargs={"net_arch":[8]})),
):
    t = time.perf_counter()
    env = EnergySlots()
    model = model_class("MlpPolicy",env, seed=17, device="cpu",gamma=.95,verbose=0,**config)
    before = [p.detach().clone() for p in model.policy.parameters()]
    model.learn(total_timesteps=128)
    changed = sum(float((p.detach()-old).abs().sum()) for p,old in zip(model.policy.parameters(),before))
    assert changed > 0, "Parameters did not change"
    assert model.num_timesteps >= 128
    snapshot = [p.detach().clone() for p in model.policy.parameters()]
    rows = evaluate(model,[201,202,203])
    assert all(torch.equal(p,old) for p,old in zip(model.policy.parameters(),snapshot))
    results[kind] = {"timesteps":model.num_timesteps,"parameter_l1_change":changed,
                     "evaluation":rows,"seconds":time.perf_counter()-t}
    env.close()
print("RL_RESULT", json.dumps(results))
