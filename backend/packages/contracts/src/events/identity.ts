import { z } from "zod";
import { defineEvent, id, ids, timestamp } from "./define.js";

const member = z.object({ userId: id, email: z.string(), displayName: z.string() });

export const identityEvents = {
  "identity.member.joined.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "A person is now an active member (the owner at setup, or an invitee's first sign-in)",
    intent: "projection",
    payload: member.extend({ owner: z.boolean().optional() }),
  }),
  "identity.member.invited.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "An invitation was sent; profile and channel membership can exist before the first sign-in",
    intent: "projection",
    payload: member,
  }),
  "identity.member.renamed.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "A member changed their full name; projections that copy names (employee profile, people search) follow",
    intent: "projection",
    payload: member,
  }),
  "identity.member.enabled.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "A disabled member was re-activated",
    intent: "projection",
    payload: z.object({ userId: id }),
  }),
  "identity.member.disabled.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "A member was offboarded: sessions end, profile becomes inactive",
    intent: "projection",
    payload: z.object({ userId: id }),
  }),
  "identity.member.erased.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "A former member's personal data was erased (a privacy request); every module removes what it holds about them. Carries the id only, never the name or email",
    intent: "projection",
    payload: z.object({ userId: id }),
  }),
  "identity.member.signed_in_new_device.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "An account was signed in to from a device it had not used before; the person is told (never for the account's first sign-in)",
    intent: "projection",
    payload: z.object({
      userId: id,
      browser: z.string().nullable(),
      os: z.string().nullable(),
      // The address the sign-in came from as the server saw it; no place is looked up for it.
      ip: z.string().nullable(),
      localNetwork: z.boolean(),
      at: timestamp,
    }),
  }),
  "identity.member.passkey_added.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "A passkey was added to an account; the person is told, since a passkey signs in without the password",
    intent: "projection",
    payload: z.object({ userId: id, passkeyId: id, name: z.string() }),
  }),
  "identity.team.deleted.v1": defineEvent({
    aggregateType: "identity.team",
    summary: "A team was deleted; projects and tasks that carried it lose their team (TEAM-scope grants no longer apply)",
    intent: "projection",
    payload: z.object({ teamId: id, name: z.string() }),
  }),
  "identity.member.roles_changed.v1": defineEvent({
    aggregateType: "identity.member",
    summary: "A member's roles changed (audit trail; grants apply on the next request without it)",
    intent: "audit",
    payload: z.object({ userId: id, roleIds: ids }),
  }),
};
