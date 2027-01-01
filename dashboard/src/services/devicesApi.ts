import { baseApi } from "./baseApi";

/**
 * Devices per student (backend/devices/views.py, docs/DEVICE_LIMIT.md). Every endpoint answers 404 while the signed feature
 * `device_limit` is off; the screens call them only with it on.
 */
export type OverLimit = "REFUSE" | "REPLACE";
export interface DeviceLimitSettings {
  /** null: no limit */
  limit: number | null;
  over_limit: OverLimit;
}
export interface StudentDevice {
  id: number;
  /** "": the app did not say */
  kind: "phone" | "tablet" | "laptop" | "";
  first_seen: string;
  last_seen: string;
}
export interface StudentDevices {
  /** the student's own number; null: the academy's */
  limit: number | null;
  academy_limit: number | null;
  can_change: boolean;
  automatic_sign_outs_30d: number;
  devices: StudentDevice[];
}

export const devicesApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getDeviceLimitSettings: build.query<DeviceLimitSettings, void>({
      query: () => "dashboard/student-devices/settings/", providesTags: ["Devices"],
    }),
    updateDeviceLimitSettings: build.mutation<DeviceLimitSettings, DeviceLimitSettings>({
      query: (body) => ({ url: "dashboard/student-devices/settings/", method: "PUT", body }), invalidatesTags: ["Devices"],
    }),
    getStudentDevices: build.query<StudentDevices, number>({
      query: (userId) => `dashboard/student-devices/${userId}/`, providesTags: ["Devices"],
    }),
    setStudentDeviceLimit: build.mutation<StudentDevices, { userId: number; limit: number | null }>({
      query: ({ userId, limit }) => ({ url: `dashboard/student-devices/${userId}/limit/`, method: "PUT", body: { limit } }),
      invalidatesTags: ["Devices"],
    }),
    removeStudentDevice: build.mutation<StudentDevices, { userId: number; deviceId: number }>({
      query: ({ userId, deviceId }) => ({ url: `dashboard/student-devices/${userId}/devices/${deviceId}/remove/`, method: "POST" }),
      invalidatesTags: ["Devices"],
    }),
  }),
});

export const {
  useGetDeviceLimitSettingsQuery, useUpdateDeviceLimitSettingsMutation, useGetStudentDevicesQuery,
  useSetStudentDeviceLimitMutation, useRemoveStudentDeviceMutation,
} = devicesApi;
