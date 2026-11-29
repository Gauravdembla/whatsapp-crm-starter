import type { ImportDto } from "@/lib/api/dto";
import { importStatusLabel } from "@/features/imports/status";

const LABEL: Partial<Record<ImportDto["status"], string>> = { uploaded: "Pick columns", mapped: "Pick columns", checking: "Cleaning", checked: "Cleaned, waiting for you" };

export const cleanerStatusLabel = (status: ImportDto["status"]): string => LABEL[status] ?? importStatusLabel(status);
