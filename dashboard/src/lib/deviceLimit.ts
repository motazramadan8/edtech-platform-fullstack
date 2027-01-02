/** The numbers of devices staff can choose (backend/devices/models.py MAX_DEVICES). */
export const DEVICE_NUMBERS = [1, 2, 3, 4, 5];

/** The value of a number's <select>: "" is no number of its own. */
export const toLimit = (value: string): number | null => (value ? Number(value) : null);
