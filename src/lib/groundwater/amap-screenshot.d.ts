// @amap/screenshot 0.0.3 ships declarations but omits them from its package exports.
// Public API: https://github.com/AMap-Web/amap-screenshot#api文档说明
declare module "@amap/screenshot" {
  export class Screenshot {
    constructor(map: unknown);
    toCanvas(): Promise<HTMLCanvasElement>;
    destroy(): void;
  }
}
