import assert from "node:assert/strict";
import test from "node:test";

import {
  compareGpu,
  compareRequirements,
  compareVersions,
  getVerdict,
  type DeviceCapabilities,
  type GameRequirements,
} from "./analyzer.ts";

test("compares version components numerically", () => {
  assert.equal(compareVersions("10.0", "9.0"), "meets");
  assert.equal(compareVersions("10.0", "11.0"), "does-not-meet");
  assert.equal(compareVersions("10.1", "10.0"), "meets");
  assert.equal(compareVersions("10.0", "10"), "meets");
});

test("invalid versions cannot pass", () => {
  assert.equal(compareVersions("unknown", "10.0"), "unknown");
  assert.equal(compareVersions("3.x", "3.2"), "unknown");
});

test("compares RAM and calculates the percent relative to recommended", () => {
  const requirements: GameRequirements = {
    gameName: "Demo",
    recommendedRamGb: 8,
  };
  const device: DeviceCapabilities = {
    osName: "Android",
    osVersion: "14",
    totalRamGb: 6,
    modelName: "Demo phone",
    processorName: "Chipset",
    supportedAbis: ["arm64-v8a"],
  };

  assert.deepEqual(compareRequirements(requirements, device)[0], {
    name: "RAM recomendada",
    recommended: "8.0 GB",
    device: "6.0 GB",
    status: "does-not-meet",
    percentageDifference: -25,
  });
});

test("compares minimum RAM as a hard requirement", () => {
  const comparisons = compareRequirements(
    { gameName: "Demo", minimumRamGb: 8, recommendedRamGb: 12 },
    {
      osName: "Android",
      osVersion: "14",
      totalRamGb: 6,
      modelName: "Demo phone",
      processorName: "Chipset",
      supportedAbis: [],
    },
  );

  assert.deepEqual(comparisons[0], {
    name: "RAM mínima",
    recommended: "8.0 GB",
    device: "6.0 GB",
    status: "does-not-meet",
  });

  assert.equal(getVerdict(comparisons).level, "no");
});

test("does not guess processor compatibility from its name", () => {
  const comparisons = compareRequirements(
    { gameName: "Demo", processorRequirement: "Chipset A" },
    {
      osName: "Android",
      osVersion: "14",
      modelName: "Demo phone",
      processorName: "Chipset B",
      supportedAbis: [],
    },
  );

  assert.equal(comparisons[0]?.status, "unknown");
});

const baseRow = { recommended: "x", device: "y" };

test("verdict: all key requirements met gives yes", () => {
  const v = getVerdict([
    { ...baseRow, name: "Android", status: "meets" },
    { ...baseRow, name: "RAM recomendada", status: "meets" },
    { ...baseRow, name: "Procesador", status: "unknown" },
  ]);
  assert.equal(v.level, "yes");
});

test("verdict: OS or OpenGL failure gives no", () => {
  const v = getVerdict([
    { ...baseRow, name: "Android", status: "does-not-meet" },
    { ...baseRow, name: "RAM recomendada", status: "meets" },
  ]);
  assert.equal(v.level, "no");
});

test("verdict: only RAM below recommended gives maybe", () => {
  const v = getVerdict([
    { ...baseRow, name: "Android", status: "meets" },
    { ...baseRow, name: "RAM recomendada", status: "does-not-meet" },
  ]);
  assert.equal(v.level, "maybe");
});

test("verdict: processor and GPU never lower the verdict", () => {
  const v = getVerdict([
    { ...baseRow, name: "Android", status: "meets" },
    { ...baseRow, name: "Procesador", status: "unknown" },
    { ...baseRow, name: "Gráficos", status: "unknown" },
  ]);
  assert.equal(v.level, "yes");
});

test("verdict: nothing comparable gives unknown", () => {
  const v = getVerdict([{ ...baseRow, name: "RAM recomendada", status: "unknown" }]);
  assert.equal(v.level, "unknown");
});

test("gpu: same family compares by model number", () => {
  assert.equal(compareGpu("Adreno (TM) 650", "Adreno 618 o superior"), "meets");
  assert.equal(compareGpu("Adreno (TM) 506", "Adreno 618"), "does-not-meet");
  assert.equal(compareGpu("Adreno (TM) 650", "Adreno 506 / Mali-G71"), "meets");
});

test("gpu: Mali G series is newer than T series", () => {
  assert.equal(compareGpu("Mali-T880", "Mali-G71"), "does-not-meet");
  assert.equal(compareGpu("Mali-G78 MP14", "Mali-G71"), "meets");
});

test("gpu: different family or missing data stays unknown", () => {
  assert.equal(compareGpu("Mali-G78 MP14", "Adreno 618"), "unknown");
  assert.equal(compareGpu(null, "Adreno 618"), "unknown");
  assert.equal(compareGpu("Apple GPU", "Adreno 618"), "unknown");
});

test("rows the game does not list are shown as not-specified after the listed ones", () => {
  const comparisons = compareRequirements(
    { gameName: "Demo", recommendedRamGb: 4 },
    {
      osName: "Android",
      osVersion: "14",
      totalRamGb: 6,
      openGlesVersion: "3.2",
      modelName: "Demo phone",
      processorName: "Chipset",
      graphicsName: "Adreno (TM) 650",
      supportedAbis: ["arm64-v8a"],
    },
  );

  assert.equal(comparisons.length, 6);
  assert.equal(comparisons[0]?.name, "RAM recomendada");
  assert.ok(comparisons.slice(1).every((item) => item.status === "not-specified"));
});

test("verdict: graphics below requirement gives maybe", () => {
  const v = getVerdict([
    { ...baseRow, name: "Android", status: "meets" },
    { ...baseRow, name: "Gráficos", status: "does-not-meet" },
  ]);
  assert.equal(v.level, "maybe");
});

test("verdict: rows the game does not list are ignored", () => {
  const v = getVerdict([
    { ...baseRow, name: "Android", status: "meets" },
    { ...baseRow, name: "RAM recomendada", status: "not-specified" },
  ]);
  assert.equal(v.level, "yes");
});
