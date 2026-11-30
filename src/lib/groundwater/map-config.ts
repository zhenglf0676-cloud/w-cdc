// Configure the existing AMap JS API 2.0 credentials in the deployment environment.
// No credentials are copied into this new module.
export const mapKey = process.env.NEXT_PUBLIC_AMAP_KEY || "";
export const mapSecurityCode = process.env.NEXT_PUBLIC_AMAP_SECURITY_CODE || "";
