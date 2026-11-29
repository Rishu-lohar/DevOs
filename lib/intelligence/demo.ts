/**
 * Intelligence Engine — Demo Sample Dataset
 * Pure TypeScript, no DB/HTTP/UI imports.
 * Clearly labelled as Demo data for users without project data.
 */

import type { IntelligenceInput } from "./types";
import { computeForecast } from "./forecast";
import { computePrioritization } from "./prioritization";
import { computeReadiness } from "./readiness";

export const DEMO_PROJECT_ID = "__demo__";
export const DEMO_PROJECT_NAME = "Demo: E-Commerce Checkout Revamp";

export function getDemoIntelligenceInput(now = new Date()): IntelligenceInput {
  const day = 24 * 3600 * 1000;
  return {
    projectId: DEMO_PROJECT_ID,
    projectName: DEMO_PROJECT_NAME,
    currentUserId: "demo-dev-1",
    hoursPerDay: 8,
    simulationRuns: 1000,
    deadline: {
      date: new Date(now.getTime() + 14 * day),
      label: "v2.0 Release",
    },
    members: [
      { id: "demo-dev-1", name: "Alex (Frontend/TS)", skills: ["typescript", "react", "frontend", "testing"] },
      { id: "demo-dev-2", name: "Sam (Backend/DB)", skills: ["backend", "database", "api", "security"] },
    ],
    milestones: [
      {
        id: "demo-ms-1",
        title: "API & Auth Hardening",
        dueDate: new Date(now.getTime() + 6 * day),
        status: "IN_PROGRESS",
      },
      {
        id: "demo-ms-2",
        title: "v2.0 Release",
        dueDate: new Date(now.getTime() + 14 * day),
        status: "PLANNED",
      },
    ],
    tasks: [
      {
        id: "demo-t1",
        title: "Design database schema migration",
        description: "Postgres schema for checkout sessions",
        status: "DONE",
        priority: "high",
        estimate: 6,
        assigneeId: "demo-dev-2",
        milestoneId: "demo-ms-1",
        startedAt: new Date(now.getTime() - 10 * day),
        completedAt: new Date(now.getTime() - 10 * day + 8 * 3600 * 1000),
        dependsOnIds: [],
      },
      {
        id: "demo-t2",
        title: "Implement Stripe webhook API endpoint",
        description: "Backend route with signature verification",
        status: "DONE",
        priority: "urgent",
        estimate: 8,
        assigneeId: "demo-dev-2",
        milestoneId: "demo-ms-1",
        startedAt: new Date(now.getTime() - 8 * day),
        completedAt: new Date(now.getTime() - 8 * day + 11 * 3600 * 1000),
        dependsOnIds: ["demo-t1"],
      },
      {
        id: "demo-t3",
        title: "Build checkout cart UI component",
        description: "React TypeScript cart summary & validation",
        status: "IN_PROGRESS",
        priority: "high",
        estimate: 12,
        assigneeId: "demo-dev-1",
        milestoneId: "demo-ms-2",
        startedAt: new Date(now.getTime() - 1 * day),
        dueDate: new Date(now.getTime() + 5 * day),
        dependsOnIds: ["demo-t1"],
      },
      {
        id: "demo-t4",
        title: "Add auth RBAC middleware & rate limiting",
        description: "Security token validation for checkout API",
        status: "TODO",
        priority: "urgent",
        estimate: 10,
        assigneeId: "demo-dev-2",
        milestoneId: "demo-ms-1",
        dueDate: new Date(now.getTime() + 4 * day),
        dependsOnIds: ["demo-t2"],
      },
      {
        id: "demo-t5",
        title: "Integrate payment confirmation page",
        description: "Frontend flow after Stripe redirect",
        status: "TODO",
        priority: "medium",
        estimate: 8,
        assigneeId: "demo-dev-1",
        milestoneId: "demo-ms-2",
        dependsOnIds: ["demo-t3", "demo-t4"],
      },
      {
        id: "demo-t6",
        title: "Write end-to-end integration tests",
        description: "Unit and integration testing for checkout",
        status: "TODO",
        priority: "high",
        estimate: 10,
        assigneeId: "demo-dev-1",
        milestoneId: "demo-ms-2",
        dueDate: new Date(now.getTime() + 12 * day),
        dependsOnIds: ["demo-t5"],
      },
      {
        id: "demo-t7",
        title: "Fix staging CI Docker build",
        description: "DevOps pipeline failing on cache step",
        status: "BLOCKED",
        priority: "high",
        estimate: 4,
        assigneeId: "demo-dev-2",
        milestoneId: "demo-ms-1",
        dependsOnIds: [],
      },
    ],
    github: {
      openPRCount: 2,
      failedChecks: 1,
      staleBranchCount: 2,
      hasReadme: true,
      securityAlerts: null,
      defaultBranch: "main",
    },
  };
}

export function runDemoIntelligence(scenarioDeadline?: Date, hoursPerDay?: number) {
  const input = getDemoIntelligenceInput();
  if (hoursPerDay) input.hoursPerDay = hoursPerDay;
  const forecast = computeForecast(
    input,
    scenarioDeadline ? { deadline: scenarioDeadline } : undefined,
  );
  const prioritization = computePrioritization(input, forecast.taskCriticality);
  const readiness = computeReadiness(input, forecast);
  return { input, forecast, prioritization, readiness };
}

