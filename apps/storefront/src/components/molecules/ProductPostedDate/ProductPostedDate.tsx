'use client';

import { formatDistanceToNow } from 'date-fns';
import { useEffect, useState } from 'react';

export const ProductPostedDate = ({
  posted,
}: {
  posted: string | null;
}) => {
  const [postedDate, setPostedDate] = useState<string | null>(null);

  // Relative time reads the current clock, which cacheComponents forbids during prerender.
  useEffect(() => {
    if (!posted) return;
    setPostedDate(formatDistanceToNow(new Date(posted), { addSuffix: true }));
  }, [posted]);

  if (!posted) return null;

  return (
    <p className='label-md text-secondary'>
      Posted: <time dateTime={posted}>{postedDate}</time>
    </p>
  );
};
