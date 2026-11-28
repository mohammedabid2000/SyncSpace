export function validateEmail(value: string): string {
  return /^\S+@\S+\.\S+$/.test(value) ? "" : "Enter a valid email";
}
