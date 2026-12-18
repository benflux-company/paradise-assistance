import { v2 as cloudinary } from "cloudinary";
import { uploadFile } from "./benflux-files-client";

// Stockage : service interne benflux-files (Cloudflare R2, servi par le CDN
// Benflux) dès que FILES_API_URL et FILES_SERVICE_SECRET sont posés ;
// Cloudinary seulement tant que ce n'est pas le cas.
function filesEnabled() {
  return Boolean(process.env.FILES_API_URL && process.env.FILES_SERVICE_SECRET);
}

export function uploadsConfigured() {
  return filesEnabled() || Boolean(process.env.CLOUDINARY_URL);
}

async function uploadToFiles(file: Buffer, folder: string, filenameHint: string): Promise<string> {
  const name = filenameHint.replace(/[^a-z0-9-]/gi, "-").toLowerCase() || "fichier";
  const stored = await uploadFile(file, { visibility: "public", folder, name });
  if (!stored.url) throw new Error("Réponse du service de fichiers invalide.");
  return stored.url;
}

// Images (and the hero video) are stored on Cloudinary rather than on local
// disk because the app runs as stateless Kubernetes pods with no persistent
// volume for uploads (only Postgres has a PVC), files written to the
// container filesystem would vanish on the next deploy/restart and wouldn't
// be shared across replicas. Cloudinary auto-configures itself from
// CLOUDINARY_URL, matching the same pattern already used by menage-api.
export async function uploadImage(file: Buffer, filenameHint: string): Promise<string> {
  if (!uploadsConfigured()) {
    throw new Error("Le stockage des fichiers n'est pas configuré : les imports d'image sont indisponibles.");
  }
  if (filesEnabled()) return uploadToFiles(file, "images", filenameHint);
  cloudinary.config({ secure: true });

  const folder = process.env.CLOUDINARY_FOLDER || "paradise-assistance";
  const publicId = `${filenameHint.replace(/[^a-z0-9-]/gi, "-").toLowerCase()}-${Math.floor(Date.now() / 1000)}`;

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { resource_type: "image", folder, public_id: publicId },
      (error, result) => {
        if (error) return reject(new Error(`Échec de l'import de l'image (Cloudinary) : ${error.message}`));
        if (!result) return reject(new Error("Réponse Cloudinary invalide."));
        resolve(result.secure_url);
      }
    );
    stream.end(file);
  });
}

export async function uploadVideo(file: Buffer, filenameHint: string): Promise<string> {
  if (!uploadsConfigured()) {
    throw new Error("Le stockage des fichiers n'est pas configuré : les imports de vidéo sont indisponibles.");
  }
  if (filesEnabled()) return uploadToFiles(file, "videos", filenameHint);
  cloudinary.config({ secure: true });

  const folder = process.env.CLOUDINARY_FOLDER || "paradise-assistance";
  const publicId = `${filenameHint.replace(/[^a-z0-9-]/gi, "-").toLowerCase()}-${Math.floor(Date.now() / 1000)}`;

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { resource_type: "video", folder, public_id: publicId },
      (error, result) => {
        if (error) return reject(new Error(`Échec de l'import de la vidéo (Cloudinary) : ${error.message}`));
        if (!result) return reject(new Error("Réponse Cloudinary invalide."));
        resolve(result.secure_url);
      }
    );
    stream.end(file);
  });
}
