// Uploads from the Environment page: a systems CSV, a diagram or list, an organization map.
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { EnvUpload } from "./types";

export interface EnvironmentImportOptions {
  wsId: string;
  /** Reload the environment and the systems. */
  refresh: () => void;
  /** An upload was made: show the uploads tab. */
  onUploaded: () => void;
  /** A proposal is ready: open its review. */
  onReview: (uploadId: string) => void;
}

export interface EnvironmentImports {
  /** A systems CSV goes through the upload-and-review flow: it is read into a proposal at once,
   * and nothing is added until the rows are accepted in the review. */
  importCsv: (f: File) => Promise<void>;
  /** Upload a diagram or list for the workspace, or (`orgMap`) the organization's map. */
  uploadFile: (f: File, orgMap?: boolean) => Promise<void>;
}

/** The Environment page's uploads; failures are shown as toasts, so the promises never reject. */
export function useEnvironmentImports({
  wsId,
  refresh,
  onUploaded,
  onReview,
}: EnvironmentImportOptions): EnvironmentImports {
  const importCsv = async (f: File) => {
    try {
      const u = await api.upload<EnvUpload>(`/workspaces/${wsId}/environment/uploads`, { file: f });
      onUploaded();
      refresh();
      const built = await api.post<EnvUpload>(`/environment/uploads/${u.id}/build-map`);
      refresh();
      if (built.status === "proposal_ready") onReview(u.id);
      else if (built.error) toast(built.error, { error: true });
    } catch (e) {
      toastError(e);
    }
  };
  const uploadFile = async (f: File, orgMap = false) => {
    try {
      const u = await api.upload<EnvUpload>(
        orgMap ? `/workspaces/${wsId}/environment/import-organization-map` : `/workspaces/${wsId}/environment/uploads`,
        { file: f },
      );
      onUploaded();
      refresh();
      if (u.status === "failed") toast(u.error || "The organization map could not be read", { error: true });
      else if (u.status === "proposal_ready") onReview(u.id);
      else toast(orgMap ? "Reading the organization map; you will review it before anything is placed" : "Uploaded");
    } catch (e) {
      toastError(e);
    }
  };
  return { importCsv, uploadFile };
}
