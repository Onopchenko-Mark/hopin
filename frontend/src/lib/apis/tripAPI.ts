import { AxiosError } from "axios";
import { handleApiError } from "@/utils/apiUtils";
import {
  ActiveTrip,
  FinishTripBody,
  Participant,
  ShareStatus,
  Trip,
  TripDefaults,
  TripListItem,
  TripPreview,
} from "@/types/trip";
import { getAuthenticatedApi } from "./api";

type Method = "get" | "post" | "put" | "delete" | "patch";

// One authenticated request; a failure is rethrown as an ApiError
const request = async <T>(method: Method, url: string, body?: unknown) => {
  try {
    const api = await getAuthenticatedApi();
    const response =
      method === "get" || method === "delete"
        ? await api[method]<T>(url)
        : await api[method]<T>(url, body);
    return response.data;
  } catch (error) {
    return handleApiError(error as AxiosError);
  }
};

// The group's trip is started, previewed and finished by its driver
export const tripApi = {
  start: (groupId: string) =>
    request<ActiveTrip>("post", `/groups/${groupId}/trip`),
  // Checks off the next stop, or with one fewer undoes the last. from is the
  // count the driver saw and stopId the stop's id, so a stale view is refused.
  progress: (
    groupId: string,
    change: { from: number; doneStops: number; stopId: string | null },
  ) => request<ActiveTrip>("put", `/groups/${groupId}/trip/progress`, change),
  cancel: (groupId: string) =>
    request<{ message: string }>("delete", `/groups/${groupId}/trip`),
  preview: (groupId: string, body: FinishTripBody) =>
    request<TripPreview>("post", `/groups/${groupId}/trip/preview`, body),
  finish: (groupId: string, body: FinishTripBody) =>
    request<Trip>("post", `/groups/${groupId}/trip/finish`, body),

  // The finish form's prefill
  defaults: () => request<TripDefaults>("get", "/trips/defaults"),
  // Finished trips, newest first; pass nextCursor for the next page
  list: (cursor?: string | null) =>
    request<{ trips: TripListItem[]; nextCursor: string | null }>(
      "get",
      cursor ? `/trips?cursor=${encodeURIComponent(cursor)}` : "/trips",
    ),
  get: (tripId: string) => request<Trip>("get", `/trips/${tripId}`),
  // Resolves to the participant with the share's new status
  updateShare: (tripId: string, participantId: string, status: ShareStatus) =>
    request<Participant>("patch", `/trips/${tripId}/shares/${participantId}`, {
      status,
    }),
};
