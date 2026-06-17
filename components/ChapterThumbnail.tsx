import React, { useEffect, useState } from 'react';
import { getZipFileNames, getImageBlob } from '../services/zipService';
import { FileArchive, AlertTriangle } from 'lucide-react';

interface Props {
  file?: File;
}

export const ChapterThumbnail: React.FC<Props> = ({ file }) => {
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    const loadThumbnail = async () => {
      if (!file) return;
      try {
        const fileNames = await getZipFileNames(file);
        const imageNames = fileNames.filter(n => n.match(/\.(jpg|jpeg|png|webp|gif)$/i)).sort();
        if (imageNames.length > 0) {
          const blobUrl = await getImageBlob(file, imageNames[0]);
          if (isMounted && blobUrl) {
            setThumbnailUrl(blobUrl);
          }
        }
      } catch (e) {
        console.error("Failed to load thumbnail", e);
      }
    };
    loadThumbnail();
    return () => {
      isMounted = false;
      // Note: we don't revoke here because it might be used elsewhere, or we can revoke if we are sure it's only used here.
      // Actually, getImageBlob creates a new object URL every time, so we should revoke it.
    };
  }, [file]);

  useEffect(() => {
    return () => {
      if (thumbnailUrl) URL.revokeObjectURL(thumbnailUrl);
    };
  }, [thumbnailUrl]);

  if (!file) {
    return (
      <div className="flex items-center justify-center w-12 h-12 bg-red-900/30 rounded-lg">
        <AlertTriangle className="w-6 h-6 text-red-400" />
      </div>
    );
  }

  if (thumbnailUrl) {
    return (
      <div className="w-12 h-12 rounded-lg overflow-hidden bg-gray-800 flex-shrink-0 border border-gray-600">
        <img src={thumbnailUrl} alt="Thumbnail" className="w-full h-full object-cover object-top" referrerPolicy="no-referrer" />
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center w-12 h-12 bg-blue-900/30 rounded-lg flex-shrink-0">
      <FileArchive className="w-6 h-6 text-blue-400" />
    </div>
  );
};
