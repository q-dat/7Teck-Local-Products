
'use client';

import { useRef } from 'react';
import useCanvasCursor from '@/hooks/use-canvasCursor';

const CanvasCursor = () => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useCanvasCursor(canvasRef);

    return (
        <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[9999] h-full w-full"
        />
    );
};

export default CanvasCursor;
