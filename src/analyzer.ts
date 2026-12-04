export type RequirementStatus =
  | "meets"
  | "does-not-meet"
  | "unknown"
  | "not-specified";

export interface GameRequirements {
  gameName: string;
  minimumOsVersion?: string;
  minimumRamGb?: number;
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

const NOT_SPECIFIED = "El juego no lo indica";

interface ParsedGpu {
  family: "adreno" | "mali" | "xclipse";
  series: number;
  model: number;
}

function parseGpus(text: string): ParsedGpu[] {
  const lower = text.toLowerCase();
  const found: ParsedGpu[] = [];

  for (const match of lower.matchAll(/adreno\D{0,8}(\d{3,4})/g)) {
    found.push({ family: "adreno", series: 0, model: Number(match[1]) });
  }
  for (const match of lower.matchAll(/mali[-\s]*([tg])?[-\s]*(\d{2,4})/g)) {
    const series = match[1] === "g" ? 2 : match[1] === "t" ? 1 : 0;
    found.push({ family: "mali", series, model: Number(match[2]) });
  }
  for (const match of lower.matchAll(/xclipse\s*(\d{3})/g)) {
    found.push({ family: "xclipse", series: 0, model: Number(match[1]) });
  }

  return found;
}

const gpuRank = (gpu: ParsedGpu) => gpu.series * 10000 + gpu.model;

/**
 * Compara la GPU del equipo con el requisito solo cuando ambas son de la misma
 * familia (Adreno con Adreno, Mali con Mali...). Es una estimación por número de
 * modelo; si no se puede comparar con seguridad devuelve "unknown".
 */
export function compareGpu(
  deviceGpu: string | null | undefined,
  requirement: string,
): RequirementStatus {
  if (!deviceGpu) {
    return "unknown";
  }

  const device = parseGpus(deviceGpu)[0];
  if (!device) {
    return "unknown";
  }

  const options = parseGpus(requirement).filter(
    (option) => option.family === device.family,
  );
  if (options.length === 0) {
    return "unknown";
  }

  const lowest = options.reduce((a, b) => (gpuRank(a) <= gpuRank(b) ? a : b));
  return gpuRank(device) >= gpuRank(lowest) ? "meets" : "does-not-meet";
}

export function compareRequirements(
  requirements: GameRequirements,
  device: DeviceCapabilities,
): RequirementComparison[] {
  const specified: RequirementComparison[] = [];
  const unspecified: RequirementComparison[] = [];

  // Sistema operativo
  if (requirements.minimumOsVersion) {
    specified.push({
      name: device.osName,
      recommended: requirements.minimumOsVersion,
      device: device.osVersion,
      status: compareVersions(device.osVersion, requirements.minimumOsVersion),
    });
  } else {
    unspecified.push({
      name: device.osName,
      recommended: NOT_SPECIFIED,
      device: device.osVersion,
      status: "not-specified",
    });
  }

  // Comparar memoria RAM mínima
  const actualRam = device.totalRamGb;
  if (requirements.minimumRamGb !== undefined) {
    specified.push({
      name: "RAM mínima",
      recommended: formatRam(requirements.minimumRamGb),
      device: actualRam != null ? formatRam(actualRam) : "No disponible",
      status:
        actualRam == null
          ? "unknown"
          : actualRam >= requirements.minimumRamGb
            ? "meets"
            : "does-not-meet",
    });
  } else {
    unspecified.push({
      name: "RAM mínima",
      recommended: NOT_SPECIFIED,
      device: actualRam != null ? formatRam(actualRam) : "No disponible",
      status: "not-specified",
    });
  }

  // Comparar memoria RAM recomendada
  if (requirements.recommendedRamGb !== undefined) {
    const percentageDifference =
      actualRam != null && requirements.recommendedRamGb > 0
        ? ((actualRam - requirements.recommendedRamGb) /
            requirements.recommendedRamGb) *
          100
        : undefined;

    specified.push({
      name: "RAM recomendada",
      recommended: formatRam(requirements.recommendedRamGb),
      device: actualRam != null ? formatRam(actualRam) : "No disponible",
      status:
        actualRam == null
          ? "unknown"
          : actualRam >= requirements.recommendedRamGb
            ? "meets"
            : "does-not-meet",
      percentageDifference:
        percentageDifference != null && Number.isFinite(percentageDifference)
          ? percentageDifference
          : undefined,
    });
  } else {
    unspecified.push({
      name: "RAM recomendada",
      recommended: NOT_SPECIFIED,
      device: actualRam != null ? formatRam(actualRam) : "No disponible",
      status: "not-specified",
    });
  }

  // OpenGL ES
  const actualGles = device.openGlesVersion;
  if (requirements.minimumOpenGlesVersion) {
    specified.push({
      name: "OpenGL ES",
      recommended: requirements.minimumOpenGlesVersion,
      device: actualGles ?? "No disponible",
      status:
        actualGles != null
          ? compareVersions(actualGles, requirements.minimumOpenGlesVersion)
          : "unknown",
    });
  } else {
    unspecified.push({
      name: "OpenGL ES",
      recommended: NOT_SPECIFIED,
      device: actualGles ?? "No disponible",
      status: "not-specified",
    });
  }

  // Procesador (no se puede verificar por nombre)
  const processor = requirements.processorRequirement?.trim();
  if (processor) {
    specified.push({
      name: "Procesador",
      recommended: processor,
      device: device.processorName,
      status: "unknown",
    });
  } else {
    unspecified.push({
      name: "Procesador",
      recommended: NOT_SPECIFIED,
      device: device.processorName,
      status: "not-specified",
    });
  }

  // Gráficos (se compara solo dentro de la misma familia de GPU)
  const graphics = requirements.graphicsRequirement?.trim();
  if (graphics) {
    specified.push({
      name: "Gráficos",
      recommended: graphics,
      device: device.graphicsName ?? "No disponible",
      status: compareGpu(device.graphicsName, graphics),
    });
  } else {
    unspecified.push({
      name: "Gráficos",
      recommended: NOT_SPECIFIED,
      device: device.graphicsName ?? "No disponible",
      status: "not-specified",
    });
  }

  // Primero lo que el juego pide, después lo que no indica.
  return [...specified, ...unspecified];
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

// Filas que no se pueden verificar con certeza por nombre: si quedan en "unknown"
// no cuentan como datos faltantes.
const SOFT_ROWS = new Set(["Procesador", "Gráficos"]);
// Requisitos "recomendados": si no se alcanzan, el juego podría correr con limitaciones.
const RECOMMENDED_ROWS = new Set(["RAM recomendada", "Gráficos"]);

/**
 * Resume las comparaciones en un veredicto simple.
 * - Las filas "not-specified" (el juego no pide eso) se ignoran.
 * - Sistema y OpenGL ES son mínimos: si fallan, el juego no es compatible.
 * - RAM y gráficos son recomendados: si no se alcanzan, podría correr con limitaciones.
 * - Procesador sin verificar nunca baja el veredicto.
 */
export function getVerdict(comparisons: RequirementComparison[]): Verdict {
  const considered = comparisons.filter((item) => item.status !== "not-specified");
  const passed = considered.filter((item) => item.status === "meets").length;
  const failedRows = considered.filter((item) => item.status === "does-not-meet");
  const unverified = considered.filter(
    (item) => item.status === "unknown" && !SOFT_ROWS.has(item.name),
  ).length;
  const hardFailures = failedRows.filter((item) => !RECOMMENDED_ROWS.has(item.name));
  const limitFailures = failedRows.filter((item) => RECOMMENDED_ROWS.has(item.name));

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

  if (limitFailures.length > 0) {
    const names = limitFailures.map((item) => item.name).join(" y ");
    return {
      ...base,
      level: "maybe",
      title: "Podría correr con limitaciones",
      message: `No alcanzas lo recomendado en: ${names}. Puede funcionar con ajustes gráficos bajos o tener tirones.`,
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
