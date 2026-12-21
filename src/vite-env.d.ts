/// <reference types="vite/client" />

declare module 'foliate-js/epub.js' {
  export class EPUB {
    constructor(loader: {
      loadText: (filename: string) => Promise<string | null>;
      loadBlob: (filename: string) => Promise<Blob | null>;
      getSize: (filename: string) => number;
      sha1?: (input: string | Uint8Array) => Promise<Uint8Array>;
    });
    init(): Promise<this>;
    metadata: any;
    rendition: any;
    sections: any[];
    toc: any[];
    loadText(uri: string): Promise<string | null>;
    loadBlob(uri: string): Promise<Blob | null>;
    getCover(): Promise<Blob | null>;
    resolveHref(href: string): { index: number; anchor: (doc: Document) => any } | null;
    destroy(): void;
  }
}
