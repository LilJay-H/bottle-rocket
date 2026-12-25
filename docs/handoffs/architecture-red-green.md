import ui | RED exit 1: src\physics\rng.ts: physics must not import UI, render or audio; pass data through a pure interface instead | GREEN exit 0: Architecture and catalog checks passed.
import render | RED exit 1: src\physics\rng.ts: physics must not import UI, render or audio; pass data through a pure interface instead | GREEN exit 0: Architecture and catalog checks passed.
import audio | RED exit 1: src\physics\rng.ts: physics must not import UI, render or audio; pass data through a pure interface instead | GREEN exit 0: Architecture and catalog checks passed.
API window | RED exit 1: src\physics\rng.ts: browser API window belongs in UI/render/audio; pass plain data instead | GREEN exit 0: Architecture and catalog checks passed.
API document | RED exit 1: src\physics\rng.ts: browser API document belongs in UI/render/audio; pass plain data instead | GREEN exit 0: Architecture and catalog checks passed.
API Canvas | RED exit 1: src\physics\rng.ts: browser API Canvas belongs in UI/render/audio; pass plain data instead | GREEN exit 0: Architecture and catalog checks passed.
API AudioContext | RED exit 1: src\physics\rng.ts: browser API AudioContext belongs in UI/render/audio; pass plain data instead | GREEN exit 0: Architecture and catalog checks passed.
Math.random | RED exit 1: src\physics\rng.ts: Math.random is forbidden in physics; inject the seeded RNG instead | GREEN exit 0: Architecture and catalog checks passed.
group non-array | RED exit 1: parts.json: bottles must be a nonempty array of bottle parts | GREEN exit 0: Architecture and catalog checks passed.
group empty | RED exit 1: parts.json: bottles must be a nonempty array of bottle parts | GREEN exit 0: Architecture and catalog checks passed.
id absent | RED exit 1: parts.json: bottles part needs a nonempty unique id | GREEN exit 0: Architecture and catalog checks passed.
id blank | RED exit 1: parts.json: bottles part needs a nonempty unique id | GREEN exit 0: Architecture and catalog checks passed.
id duplicate | RED exit 1: parts.json: duplicate id bottle_mineral; assign a unique id | GREEN exit 0: Architecture and catalog checks passed.
slot mismatch | RED exit 1: parts.json: bottle_mineral slot must be bottle | GREEN exit 0: Architecture and catalog checks passed.
default missing | RED exit 1: parts.json: defaultLoadout.bottle must reference an existing bottle id | GREEN exit 0: Architecture and catalog checks passed.
default wrong slot | RED exit 1: parts.json: defaultLoadout.bottle must reference an existing bottle id | GREEN exit 0: Architecture and catalog checks passed.
invalid JSON syntax | RED exit 1: SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2) | GREEN exit 0: Architecture and catalog checks passed.
id non-string | RED exit 1: parts.json: bottles part needs a nonempty unique id | GREEN exit 0: Architecture and catalog checks passed.
