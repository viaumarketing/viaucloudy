/// <reference types="expo/types" />

// Image assets required by the brand modules (Metro asset registry ids).
declare module '*.png' {
  const asset: number;
  export default asset;
}
