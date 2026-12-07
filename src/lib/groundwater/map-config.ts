import { getExistingAMapConfig } from "@/components/location-picker";
const existing = getExistingAMapConfig();
export const mapKey = process.env.NEXT_PUBLIC_AMAP_KEY || existing.key;
export const mapSecurityCode =
  process.env.NEXT_PUBLIC_AMAP_SECURITY_CODE || existing.securityCode;
