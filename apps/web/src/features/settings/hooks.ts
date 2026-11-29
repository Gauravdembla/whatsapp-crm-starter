"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { settingsApi } from "./api";

export function useGoogleSheetsSettings() {
  return useQuery({ queryKey: queryKeys.settings.googleSheets(), queryFn: settingsApi.googleSheets });
}

export function useSaveGoogleSheets() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: settingsApi.saveGoogleSheets,
    onSuccess: (data) => qc.setQueryData(queryKeys.settings.googleSheets(), data),
  });
}

export function useTestGoogleSheets() {
  return useMutation({ mutationFn: settingsApi.testGoogleSheets });
}
