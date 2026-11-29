import { api, unwrap } from "@/lib/api/client";
import type { GoogleSheetsBody, GoogleSheetsSettings, GoogleSheetsTest } from "@/lib/api/dto";

export const settingsApi = {
  googleSheets: (): Promise<GoogleSheetsSettings> => unwrap(api.GET("/v1/settings/google-sheets")),
  saveGoogleSheets: (body: GoogleSheetsBody): Promise<GoogleSheetsSettings> => unwrap(api.PUT("/v1/settings/google-sheets", { body })),
  testGoogleSheets: (): Promise<GoogleSheetsTest> => unwrap(api.POST("/v1/settings/google-sheets/test")),
};
