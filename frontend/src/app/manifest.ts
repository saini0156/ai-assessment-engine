import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "KP Nexora",
    short_name: "KP Nexora",
    description:
      "Turn a syllabus into practice quizzes with instant, plain-language explanations.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#fdfaf6",
    theme_color: "#070d17",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
