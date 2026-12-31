import {
  BarChart3,
  BookOpen,
  Compass,
  FileText,
  GraduationCap,
  Layers,
  PenTool,
  Users,
} from 'lucide-react';
import { isSafeHttpsUrl } from '../../lib/academicMarketplace';

interface AcademicCategoryIconProps {
  iconKey?: string;
  iconUrl?: string;
  alt?: string;
  className?: string;
}

const ICON_MAP = {
  compass: Compass,
  pen: PenTool,
  book: BookOpen,
  graduation: GraduationCap,
  chart: BarChart3,
  file: FileText,
  users: Users,
  layers: Layers,
} as const;

export function AcademicCategoryIcon({
  iconKey = 'book',
  iconUrl,
  alt = '',
  className = 'w-5 h-5',
}: AcademicCategoryIconProps) {
  if (iconUrl && isSafeHttpsUrl(iconUrl)) {
    return (
      <img
        src={iconUrl}
        alt={alt}
        className={`${className} object-contain rounded`}
        loading="lazy"
      />
    );
  }
  const Icon = ICON_MAP[iconKey as keyof typeof ICON_MAP] || BookOpen;
  return <Icon className={className} />;
}
