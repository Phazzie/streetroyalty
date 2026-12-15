import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/print-files/$id")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const { authorizePrintFile } = await import("@/lib/studio/repo.server");
        const { openFile } = await import("@/lib/files/store.server");
        const token = new URL(request.url).searchParams.get("token");
        if (!authorizePrintFile(params.id, token))
          return new Response("Not found", { status: 404 });
        // Only finished pictures are handed out; a removed file is as missing as one never kept.
        const file = await openFile(params.id);
        if (!file) return new Response("Not found", { status: 404 });
        return new Response(file.body, {
          headers: {
            "content-type": file.mime,
            "content-length": String(file.byteSize),
            "cache-control": "public, max-age=31536000, immutable",
          },
        });
      },
    },
  },
});
