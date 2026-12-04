export type RequirementStatus = "meets" | "does-not-meet" | "unknown";

export interface GameRequirements {
  gameName: string;
  minimumOsVersion?: string;
  recommendedRamGb?: number;
  minimumOpenGlesVersion?: string;
  processorRequirement?: string;
  graphicsRequirement?: string;
  sourceUrl?: string;
}

export interface DeviceCapabilities {
  osName: string;
  osVersion: string;
  platformApiLevel?: number | null;
  totalRamGb?: number | null;
  openGlesVersion?: string | null;
  webGlVersion?: string | null;
  graphicsName?: string | null;
  modelName: string;
  processorName: string;
  supportedAbis: string[];
}

export interface RequirementComparison {
  name: string;
  recommended: string;
  device: string;
  status: RequirementStatus;
  percentageDifference?: number;
}

export function isValidVersionFormat(value: string): boolean {
  const parts = value.trim().split(".");
  return (
    parts.length > 0 &&
    parts.every((part) => part.length > 0 && /^\d+$/.test(part))
  );
}

export function compareVersions(
  actual: string,
  minimum: string,
): RequirementStatus {
  if (!isValidVersionFormat(actual) || !isValidVersionFormat(minimum)) {
    return "unknown";
  }

  const actualParts = actual.trim().split(".").map(Number);
  const minimumParts = minimum.trim().split(".").map(Number);
  const partCount = Math.max(actualParts.length, minimumParts.length);

  for (let index = 0; index < partCount; index += 1) {
    const actualPart = actualParts[index] ?? 0;
    const minimumPart = minimumParts[index] ?? 0;
    if (actualPart !== minimumPart) {
      return actualPart > minimumPart ? "meets" : "does-not-meet";
    }
  }

  return "meets";
}

export function compareRequirements(
  requirements: GameRequirements,
  device: DeviceCapabilities,
): RequirementComparison[] {
  const comparisons: RequirementComparison[] = [];

  if (requirements.minimumOsVersion) {
    comparisons.push({
      name: device.osName,
      recommended: requirements.minimumOsVersion,
      device: device.osVersion,
      status: compareVersions(device.osVersion, requirements.minimumOsVersion),
    });
  }

  if (requirements.recommendedRamGb !== undefined) {
    const actual = device.totalRamGb;
    const percentageDifference =
      actual != null && requirements.recommendedRamGb > 0
        ? ((actual - requirements.recommendedRamGb) /
            requirements.recommendedRamGb) *
          100
        : undefined;

    comparisons.push({
      name: "Memoria RAM",
      recommended: formatRam(requirements.recommendedRamGb),
      device: actual != null ? formatRam(actual) : "No disponible",
      status:
        actual == null
          ? "unknown"
          : actual >= requirements.recommendedRamGb
            ? "meets"
            : "does-not-meet",
      percentageDifference:
        percentageDifference != null && Number.isFinite(percentageDifference)
          ? percentageDifference
          : undefined,
    });
  }

  if (requirements.minimumOpenGlesVersion) {
    const actual = device.openGlesVersion;
    comparisons.push({
      name: "OpenGL ES",
      recommended: requirements.minimumOpenGlesVersion,
      device: actual ?? "No disponible",
      status:
        actual != null
          ? compareVersions(actual, requirements.minimumOpenGlesVersion)
          : "unknown",
    });
  }

  if (requirements.processorRequirement?.trim()) {
    comparisons.push({
      name: "Procesador",
      recommended: requirements.processorRequirement.trim(),
      device: device.processorName,
      status: "unknown",
    });
  }

  if (requirements.graphicsRequirement?.trim()) {
    comparisons.push({
      name: "Gráficos",
      recommended: requirements.graphicsRequirement.trim(),
      device: device.graphicsName ?? "No disponible",
      status: "unknown",
    });
  }

  return comparisons;
}

export function formatRam(gigabytes: number): string {
  return `${gigabytes.toFixed(1)} GB`;
}

export type VerdictLevel = "yes" | "maybe" | "no" | "unknown";

export interface Verdict {
  level: VerdictLevel;
  title: string;
  message: string;
  passed: number;
  failed: number;
  unverified: number;
}

const SOFT_ROWS = new Set(["Procesador", "Gráficos"]);

/**
 * Resume las comparaciones en un veredicto simple.
 * - Sistema y OpenGL ES son requisitos mínimos: si fallan, el juego no es compatible.
 * - La RAM es "recomendada": si no se alcanza, el juego podría correr con limitaciones.
 * - Procesador y gráficos no se pueden verificar por nombre, así que nunca bajan el veredicto.
 */
export function getVerdict(comparisons: RequirementComparison[]): Verdict {
  const key = comparisons.filter((item) => !SOFT_ROWS.has(item.name));
  const passed = key.filter((item) => item.status === "meets").length;
  const failedRows = key.filter((item) => item.status === "does-not-meet");
  const unverified = key.filter((item) => item.status === "unknown").length;
  const hardFailures = failedRows.filter((item) => item.name !== "Memoria RAM");
  const ramFailed = failedRows.some((item) => item.name === "Memoria RAM");

  const base = { passed, failed: failedRows.length, unverified };

  if (hardFailures.length > 0) {
    const names = hardFailures.map((item) => item.name).join(" y ");
    return {
      ...base,
      level: "no",
      title: "Tu equipo no es compatible",
      message: `No cumple el mínimo en: ${names}.`,
    };
  }

  if (ramFailed) {
    return {
      ...base,
      level: "maybe",
      title: "Podría correr con limitaciones",
      message:
        "Tu memoria RAM está por debajo de la recomendada. Puede funcionar con ajustes gráficos bajos o tener tirones.",
    };
  }

  if (passed === 0) {
    return {
      ...base,
      level: "unknown",
      title: "No hay datos suficientes",
      message:
        "No pudimos comparar ningún requisito con tu equipo. Prueba desde la app o con otro navegador.",
    };
  }

  if (unverified > 0) {
    return {
      ...base,
      level: "maybe",
      title: "Probablemente sí",
      message:
        "Lo que pudimos medir cumple, pero faltan datos de tu equipo para confirmarlo del todo.",
    };
  }

  return {
    ...base,
    level: "yes",
    title: "Tu equipo puede correrlo",
    message: "Cumples todos los requisitos que pudimos verificar.",
  };
}
