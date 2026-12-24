/** 貼り付けた文字、登録用リンク（…/#token=…）、QR コードの中身からトークンを取り出す。形が違えば undefined */
export const readToken = (text: string): string | undefined =>
  /^(?:https?:\/\/\S+#token=)?(dh1\.[\w-]+\.[\w-]+)$/.exec(text.trim())?.[1];
