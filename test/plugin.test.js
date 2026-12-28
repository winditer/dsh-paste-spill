import { test } from "node:test";
import assert from "node:assert/strict";
import { apply, inject } from "../lib/index.js";

/**
 * Minimal fake of the cordis host ctx surface this plugin touches.
 *
 * `hostPath` is read with an explicit `in` check rather than a destructuring
 * default, because a default would also fire for an explicitly-passed
 * `undefined` — which is exactly the case one test needs to exercise.
 */
function makeCtx(options = {}) {
  const hostPath = "hostPath" in options ? options.hostPath : "/attachments/pasted-text-1.txt";
  const boundary = options.boundary ?? { openTurnStartSeq: 5, lastTurn: 2 };
  const handlers = new Map();
  const appended = [];
  const agents = "agents" in options ? options.agents : { turnBoundaryOf: () => boundary };
  const projections = "projections" in options ? options.projections : { stateOf: () => boundary };
  const session = {
    header: { id: "sess-1" },
    append(type, data) {
      appended.push({ type, data });
      return { type, data };
    },
  };
  const agent = { session };
  const ctx = {
    logger: { warn() {} },
    on(name, handler) {
      handlers.set(name, handler);
      return () => handlers.delete(name);
    },
    get(name) {
      if (name !== "attachments") return undefined;
      return {
        fileHostPath() {
          return hostPath;
        },
      };
    },
    agents,
    sessionProjections: projections,
  };
  const fire = async (name, payload, next = async () => ({ kind: "continue" })) => {
    const handler = handlers.get(name);
    if (handler === undefined) throw new Error(`no handler for ${name}`);
    return await handler(payload, next);
  };
  return { ctx, agent, session, appended, fire, handlers };
}

const pastedMessage = (content) => ({ id: "m1", content });

test("declares only agents as an injected service", () => {
  assert.deepEqual(inject, ["agents"]);
});

test("the boundary comes from ctx.agents.turnBoundaryOf on a 0.3+ host", async () => {
  const { ctx, agent, appended, fire } = makeCtx({
    agents: { turnBoundaryOf: () => ({ openTurnStartSeq: 7, lastTurn: 4 }) },
    projections: { stateOf: () => ({ openTurnStartSeq: 1, lastTurn: 1 }) },
  });
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].data.turn, 4, "the agents service wins over the deprecated projection read");
});

test("a host without the agents service falls back to the projection registry", async () => {
  const { ctx, agent, appended, fire } = makeCtx({
    agents: undefined,
    projections: { stateOf: () => ({ openTurnStartSeq: 3, lastTurn: 6 }) },
  });
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].data.turn, 6);
});

test("a host with neither boundary source appends nothing and keeps the step", async () => {
  const { ctx, agent, appended, fire } = makeCtx({ agents: undefined, projections: undefined });
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  const decision = await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.deepEqual(decision, { kind: "continue" });
  assert.deepEqual(appended, []);
});

test("inbox capture alone does not append to the session", async () => {
  const { ctx, agent, appended, fire } = makeCtx();
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  assert.deepEqual(appended, []);
});

test("pre-step appends a presented event for a captured paste", async () => {
  const { ctx, agent, appended, fire } = makeCtx();
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].type, "deliverables/presented");
  assert.deepEqual(appended[0].data, {
    turn: 2,
    callId: "paste:0123456789ab",
    files: [{ path: "/attachments/pasted-text-1.txt", description: "粘贴的大文本" }],
  });
});

test("pre-step does not append twice for one capture", async () => {
  const { ctx, agent, appended, fire } = makeCtx();
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.equal(appended.length, 1);
});

test("pre-step appends nothing when no paste was captured", async () => {
  const { ctx, agent, appended, fire } = makeCtx();
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([{ type: "text", text: "just typing" }]),
  });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.deepEqual(appended, []);
});

test("pre-step drops the capture when the turn boundary gate rejects", async () => {
  const { ctx, agent, appended, fire } = makeCtx({ boundary: { openTurnStartSeq: null, lastTurn: 0 } });
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.deepEqual(appended, []);
});

test("pre-step does not append when fileHostPath resolves nothing", async () => {
  const { ctx, agent, appended, fire } = makeCtx({ hostPath: undefined });
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.deepEqual(appended, []);
});

test("pre-step honors a rejecting decision and an aborted signal", async () => {
  const rejecting = makeCtx();
  apply(rejecting.ctx);
  await rejecting.fire("agent/inbox/inserted", {
    agent: rejecting.agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  await rejecting.fire("agent/pre-step", { agent: rejecting.agent, signal: { aborted: false } }, async () => ({ kind: "reject" }));
  assert.deepEqual(rejecting.appended, []);

  const aborted = makeCtx();
  apply(aborted.ctx);
  await aborted.fire("agent/inbox/inserted", {
    agent: aborted.agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  await aborted.fire("agent/pre-step", { agent: aborted.agent, signal: { aborted: true } });
  assert.deepEqual(aborted.appended, []);
});

test("an append failure is swallowed and never rejects the step", async () => {
  const { ctx, agent, session, fire } = makeCtx();
  session.append = () => {
    throw new Error("session append cannot reenter while another append is being published");
  };
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:0123456789abcdef", name: "pasted-text-1.txt", bytes: 60000 } },
    ]),
  });
  const decision = await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.deepEqual(decision, { kind: "continue" });
});
test("a fold sidecar produces no presented card, while a spilled paste still does", async () => {
  // The end-to-end statement of the requirement: a 4000-50000 fold is visible ONLY
  // as the composer chip. Its sidecar rides the submission but must not also add a
  // timeline card -- that card was the duplicate being removed.
  const { ctx, agent, appended, fire } = makeCtx();
  apply(ctx);
  await fire("agent/inbox/inserted", {
    agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:folded0000000a", name: "folded-text-1.json", bytes: 6008 } },
    ]),
  });
  await fire("agent/pre-step", { agent, signal: { aborted: false } });
  assert.deepEqual(appended, [], "the fold sidecar adds no card");

  // The spilled paste is the case that DOES get a card, and it must be unaffected.
  // A fresh harness, and its OWN `fire`: each harness owns its handler map, so
  // firing through the first one would deliver the second agent to the first ctx.
  const spilled = makeCtx();
  apply(spilled.ctx);
  await spilled.fire("agent/inbox/inserted", {
    agent: spilled.agent,
    message: pastedMessage([
      { type: "file", attachment: { attachmentId: "sha256:spill00000000b", name: "pasted-text-2.json", bytes: 60154 } },
    ]),
  });
  await spilled.fire("agent/pre-step", { agent: spilled.agent, signal: { aborted: false } });
  assert.equal(spilled.appended.length, 1, "the spilled paste still gets its card");
  assert.equal(spilled.appended[0].type, "deliverables/presented");
});
