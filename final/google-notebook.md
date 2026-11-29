# Latent Footsteps: Interactive Spatial-Semantic Installation
## Technical & Conceptual Specification (Project Context for Claude)

---

### 1. Executive Summary & Vision

**Latent Footsteps** is an interactive spatial installation that translates high-dimensional semantic vector space into physical floor space. 

By tracking human movement across projected floor choices, the system detects physical decisions made by participants in real time. When two or more participants commit to different options, an embedding engine calculates the hidden semantic bridge between their choices upfront—projecting visual vector lines and connecting concepts onto the floor directly beneath their feet.

**Primary Goal:** Transform passive architectural space into an active "space of possibilities" where physical movement accelerates meaningful human connection through vector embeddings.

---

### 2. Conceptual Framework

* **Physical Space as Latent Space:** Physical trajectories across a floor correspond to movement across a continuous manifold of ideas, values, or aesthetic choices.
* **Upfront Semantic Exposure:** In conventional social interaction, discovering shared conceptual bridges takes long conversations or chance. Vector embeddings compute the latent centroid between arbitrary choices instantaneously.
* **Synchronized Rhythmic Choice:** Interaction operates on discrete, timed rounds (the "Pulse"). A global visual timer forces participants to commit to spatial positions simultaneously, creating shared tension and collective release.

---

### 3. System Architecture & Component Diagram

```
+-----------------------------------------------------------------------------------+
|                                 PHYSICAL SPACE                                    |
|                                                                                   |
|     +--------------------+                       +--------------------+           |
|     |   Participant A    |                       |   Participant B    |           |
|     | (Stands on 'Pollock')                      | (Stands on 'Casey')|           |
|     +---------+----------+                       +---------+----------+           |
|               |                                            |                      |
+---------------|--------------------------------------------|----------------------+
                |                                            |
        [Overhead Camera]                            [Ceiling Projector]
                |                                            ^
                v                                            | (Rendered visuals & text)
+------------------------------------------------------------|----------------------+
| SOFTWARE ENGINE (Local Workstation)                        |                      |
|                                                            |                      |
|  1. Vision / Tracking Layer (OpenCV / TouchDesigner / MediaPipe)                  |
|     - Overhead tracking of participant (x, y) centroids & velocity               |
|     - Dwell detection (velocity < threshold over active target zones)             |
|                                                            |                      |
|  2. Interaction & State Machine (Timer / Pulse Engine)     |                      |
|     - Synchronized round clock (10s countdown)             |                      |
|     - Lock-in signal trigger at T=0                        |                      |
|                                                            |                      |
|  3. Semantic Engine (Python / Sentence-Transformers / LLM) |                      |
|     - Vector embedding lookup for selected nodes           |                      |
|     - Centroid calculation: V_bridge = normalize((V_A + V_B) / 2)                |
|     - Nearest neighbor lookup / LLM prompt -> "Connecting Concept"                |
|                                                            |                      |
|  4. Graphics & Projection Mapping Engine (TouchDesigner / WebGL)                  |
|     - Floor target zone rendering                          |----------------------+
|     - Dwell progress rings (visual feedback)               |
|     - Connecting vector line + text placement between A & B|
+------------------------------------------------------------+
```

---

### 4. Technical Stack Recommendation

| Subsystem | Primary Tech Option | Alternative Option | Notes |
| :--- | :--- | :--- | :--- |
| **Vision / Tracking** | TouchDesigner Blob Tracking / Optical Flow | OpenCV (Python) + YOLO / ByteTrack | TouchDesigner allows visual tuning of camera thresholding & coordinate mapping. |
| **Hardware Sensing** | Wide-angle USB/RTSP Camera | Microsoft Kinect v2 / Orbbec Femto Mega | Depth cameras bypass lighting issues, but RGB + thresholding works well for high-contrast floors. |
| **Projection Mapping** | TouchDesigner Projector Mapping | MadMapper / Processing | TouchDesigner handles both tracking and projection natively. |
| **Semantic Engine** | Python (`sentence-transformers` / `all-MiniLM-L6-v2`) | OpenAI API / Gemini API (Fast LLM bridge) | Local embeddings provide offline speed (<20ms); LLM provides hyper-articulate concept phrases. |
| **Inter-Process Comm.** | OSC (Open Sound Control over UDP) | WebSockets / Shared Memory (Spout/Syphon) | Python sends `/select/participantA "Pollock"` -> TouchDesigner via OSC. |

---

### 5. Detailed Interaction State Machine

1. **State 1: PROMPT & WAVE (T = 10s down to 3s)**
   * Floor projects 3–5 choice nodes (e.g., Artist names, philosophical terms, imagery).
   * A central or perimeter visual timer ring counts down.
   * Participants walk freely across the space.

2. **State 2: DWELL & COMMIT (T = 3s down to 0s)**
   * When a participant pauses on a target zone, an expanding ring under their feet fills up (dwell visual feedback).
   * If they stay still as T reaches 0, their choice is locked in.

3. **State 3: LOCK-IN & COMPUTATION (T = 0s)**
   * System captures choices: `Participant A -> 'Jackson Pollock'`, `Participant B -> 'Casey Reas'`.
   * Camera locks $(x_A, y_A)$ and $(x_B, y_B)$ physical coordinates.
   * Semantic engine calculates the embedding bridge term.

4. **State 4: THE BRIDGE REVEAL (Duration: 6s)**
   * Floor choice nodes fade out slightly.
   * A glowing vector line draws across the floor connecting $(x_A, y_A)$ to $(x_B, y_B)$.
   * The calculated connecting term (e.g., *"Algorithmic Action"* or *"Procedural Abstraction"*) projects at the midpoint $(x_{mid}, y_{mid})$ or pulses along the connecting line.

5. **State 5: RESET & CYCLE (Duration: 2s)**
   * Visuals dissolve into a fresh wave of choices.
   * Round counter increments.

---

### 6. Semantic Engine Logic (Algorithmic Options)

#### Option A: Vector Centroid & Nearest Vocabulary Neighbor (Pure Mathematical)
Given choice vectors $\vec{v}_A$ and $\vec{v}_B$:
$$\vec{v}_{\text{mid}} = \frac{\vec{v}_A + \vec{v}_B}{\|\vec{v}_A + \vec{v}_B\|}$$
Search a pre-curated concept corpus $C = \{w_1, w_2, \dots, w_N\}$ for $\arg\max_{w \in C} \cos(\vec{v}_{\text{mid}}, \vec{v}_w)$.

#### Option B: LLM Zero-Shot Synthesis (Rich Conceptual Phrases)
Send a structured prompt to a fast local or cloud LLM:
```json
{
  "system": "You are a conceptual curator for an interactive art installation.",
  "prompt": "Find the single crisp, evocative phrase (1-3 words) that forms the deepest conceptual or aesthetic bridge between 'Jackson Pollock' and 'Casey Reas'. Output JSON: {\"bridge\": \"...\"}"
}
```

#### Option C: Hybrid Architecture (Recommended)
Use Vector Search to find top 3 candidate categories, then pass candidates to a light LLM for final thematic polish in under 150ms.

---

### 7. Code Implementation Outline for Claude

When instructing Claude to generate software modules for this project, use this modular target architecture:

```
latent-footsteps/
├── config.py                 # Floor dimensions, camera indices, OSC ports, target choices
├── vision_tracker.py         # OpenCV / Camera ingestion, blob/centroid tracking, zone collision
├── semantic_engine.py        # SentenceTransformer embedding logic & LLM fallback bridge
├── osc_bridge.py             # Transmits coordinates and bridge terms between Python & TouchDesigner
├── main_controller.py        # Central state machine (Timer, State transitions, Event loop)
└── touchdesigner/
    └── spatial_projection.toe # TouchDesigner project file with mapping, shaders, and UI text
```

---

### 8. Recommended Next Development Steps

1. **Step 1: Software Prototype (Keyboard/Mouse Simulation)**
   * Build `semantic_engine.py` in Python to test arbitrary pairs of choices and evaluate the quality of the connecting bridge words.
2. **Step 2: OSC Communication Pipeline**
   * Connect Python script to TouchDesigner over OSC to test sending text strings and drawing dynamic lines between 2 screen coordinates.
3. **Step 3: Vision Tracking Calibration**
   * Set up overhead camera in TouchDesigner or OpenCV, define target floor bounding boxes, and test dwell detection accuracy.
4. **Step 4: Full Space Projection Mapping & User Testing**
   * Mount camera & projector ceiling rig; calibrate perspective mapping (homography matrix); test multi-user timed interaction.
