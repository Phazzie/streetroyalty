import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/print-files/$id")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const { readPrintFile, authorizePrintFile } = await import("@/lib/studio/repo.server");
        const token = new URL(request.url).searchParams.get("token");
        if (!authorizePrintFile(params.id, token))
          return new Response("Not found", { status: 404 });
        const file = await readPrintFile(params.id);
        // Only pictures are handed out. Older rows can hold other data, such as all-over recipes.
        if (!file || !file.mime.startsWith("image/"))
          return new Response("Not found", { status: 404 });
        const copy = new ArrayBuffer(file.bytes.byteLength);
        new Uint8Array(copy).set(file.bytes);
        return new Response(copy, {
          headers: {
            "content-type": file.mime,
            "cache-control": "public, max-age=31536000, immutable",
          },
        });
      },
    },
  },
});
