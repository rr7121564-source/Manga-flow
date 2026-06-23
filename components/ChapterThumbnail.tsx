import React, { useEffect, useState } from 'react';
import { getZipFileNames, getImageBlob } from '../services/zipService';
import { FileArchive, AlertTriangle } from 'lucide-react';

interface Props {
  file?: File;
  serialNumber?: string;
  onImageCountLoaded?: (count: number) => void;
}

export const ChapterThumbnail: React.FC<Props> = ({ file, serialNumber, onImageCountLoaded }) => {
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    const loadThumbnail = async () => {
      if (!file) return;
      try {
        const fileNames = await getZipFileNames(file);
        const imageNames = fileNames.filter(n => n.match(/\.(jpg|jpeg|png|webp|gif)$/i)).sort();
        if (onImageCountLoaded) {
          onImageCountLoaded(imageNames.length);
        }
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
    };
  }, [file]); // Removed onImageCountLoaded from dependency array to prevent loops if its reference changes

  useEffect(() => {
    return () => {
      if (thumbnailUrl) URL.revokeObjectURL(thumbnailUrl);
    };
  }, [thumbnailUrl]);

  if (!file) {
    return (
      <div className="relative">
        <div className="flex items-center justify-center w-14 h-14 bg-red-900/30 rounded-full flex-shrink-0 border border-red-600">
          <AlertTriangle className="w-6 h-6 text-red-400" />
        </div>
        {serialNumber && (
          <div className="absolute -top-1 -right-2 bg-blue-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full border border-black shadow-md z-10 font-mono">
            {serialNumber}
          </div>
        )}
      </div>
    );
  }

  if (thumbnailUrl) {
    return (
      <div className="relative">
        <div className="w-14 h-14 rounded-full overflow-hidden bg-gray-800 flex-shrink-0 border border-gray-600">
          <img src={thumbnailUrl} alt="Thumbnail" className="w-full h-full object-cover object-top" referrerPolicy="no-referrer" />
        </div>
        {serialNumber && (
          <div className="absolute -top-1 -right-2 bg-blue-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full border border-black shadow-md z-10 font-mono">
            {serialNumber}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex items-center justify-center w-14 h-14 bg-blue-900/30 rounded-full flex-shrink-0 border border-blue-600/30">
        <FileArchive className="w-6 h-6 text-blue-400" />
      </div>
      {serialNumber && (
        <div className="absolute -top-1 -right-2 bg-blue-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full border border-black shadow-md z-10 font-mono">
          {serialNumber}
        </div>
      )}
    </div>
  );
};
