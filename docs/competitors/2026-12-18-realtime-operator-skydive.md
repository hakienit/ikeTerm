# Realtime computer operator in ChatGPT and Codex ("Skydive")

Date: 2026-12-18. Ticket IKE-342. Method: three public pages read through a fetch tool, summarised in our own words.
Nothing was installed or run, no project or owner data was sent, no account was used. Web text was treated as data.
Claims about speed come from the vendor and one newsletter that repeats them; none was tested by us.

Sources:
- Help centre article for the Mac feature: https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac
- Launch report: https://venturebeat.com/orchestration/openai-unveils-skydive-a-persistent-audio-visual-agent-that-controls-your-entire-computer-by-voice-in-near-realtime
- Speed write-up: https://latent.space/p/ainews-template-substack-style-6ccd999f58f86e89/
- Announcement post on X (not fetched, only listed in search): https://x.com/OpenAIDevs/status/2132559140262416852

## 1. What it is

A mode inside the vendor's desktop chat and coding apps (macOS only at launch, announced 2026-12-14) in which an agent
watches the whole screen as live video, listens to the microphone, and moves the pointer and types, while the person
talks or types alongside. The person can change the request in the middle of a task. The agent has its own visible
pointer and can point at or mark things on screen. A small floating bar holds the controls.

## 2. Why it is fast

- The older way is a loop: take a picture of the screen, send it to the model, wait, act, take another picture. Each turn
  costs a round trip plus the model's thinking time.
- Here the screen and the voice are sent as a continuous stream, so the model keeps seeing the result of its own action
  and can start the first step before the person has finished speaking.
- Reported figures (vendor): reaction to an on-screen change 17 times faster on the default tier and 26 times on the
  fastest tier than the vendor's older computer use; a benchmark task that took about 11 minutes took about 2, at similar
  accuracy. The transport is said to be WebRTC and the model a streaming variant of the vendor's mid-size model.
- The same sources say much of the remaining wait is the application or web page loading, not the model. Early hands-on
  tests were mixed on reliability. Speed is the claim; reliability is the open question.

## 3. Controls and safety, as described

- Needs two macOS permissions: screen recording and accessibility (device control); the microphone is optional.
- Stop button; pressing Escape twice; moving the physical mouse or typing pauses or overrides the agent; muting the
  microphone stops listening; closing the bar only hides it.
- The agent pauses before consequential steps such as sending a message or deleting a file. A fast filter reads every
  step before it runs and hands risky cases (destructive actions, abuse) to a stronger model.
- No video or audio is kept. When a safety filter flags a session, a transcript, a text summary of the screen and the
  action record may be kept for 30 days.
- Weak spots the sources name: no way to black out a sensitive window, background windows and extra monitors are also
  seen, benign sessions can be flagged by mistake, usage is metered (a time allowance shared with other products, a pause
  at half of it, a per-minute credit price after it).

## 4. What ikeTerm can take (ideas only)

1. A **streaming, interruptible conversation** with the Internal Agent instead of one request and one answer: the person
   can add or change an instruction while it works (ikeTerm already has queue-or-stop semantics for steering a run; this
   extends the idea to the bot).
2. **Voice in, with the first step starting before the sentence ends.** Needs speech recognition fast enough to give
   partial text.
3. **A visible "operator" state**: one always-visible control with Stop, a shortcut, and "any physical input from the owner
   pauses the agent". This is a good safety pattern on its own and needs no model.
4. **Pause before consequential steps** as a rule enforced by the host, not by a model filter: the existing never
   pre-approved list (force push, release, policy change, extension install) already says which steps.
5. **Honest usage display**: time or turns used, a pause at a fixed share, never a silent continue.

## 5. What ikeTerm must not take

- Control of the whole computer. Skydive's scope (every window, every monitor, any app) is the opposite of ikeTerm's
  decisions D1 to D5 (a run reaches only its project and toolchains, no credentials, chat may only ask and stop, approval
  only by PIN or in the app). A pointer-and-keyboard agent can click an approval button or type a PIN. It must never be
  able to touch ikeTerm's own approval and push controls.
- Cloud processing of screen video by default. ikeTerm is local-first, and the only model access today is the owner's own
  command-line login: there is no API key and no realtime audio or video interface in that login. A live-video model needs a
  different access path, which is a decision for the owner (see the plan, section 2.3).
- Their wording, labels, icons and screenshots. Ours are Vietnamese and our own.

## 6. On "faster with Rust"

The model round trip and the loading time of the target application dominate; the sources say so themselves. Rust helps in
the parts the host owns: low-latency screen capture and encoding, injecting pointer and keyboard events, local speech
recognition, no web-view or JavaScript hop between capture and network, and a small memory footprint on a laptop that also
runs the owner's own sessions. It does not make a model answer faster. Any "faster than" claim for ikeTerm must be
measured against the same task, not assumed.

## 7. Not verified

Nothing here was run. The feature is Mac-only and paid, so no hands-on test was possible. Numbers are the vendor's. The
announcement post could not be fetched. How the filters decide, and how the transport behaves under packet loss, are not
public in the pages read.
