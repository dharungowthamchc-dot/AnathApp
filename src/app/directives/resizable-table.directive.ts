import { AfterViewInit, Directive, ElementRef, OnDestroy, inject } from '@angular/core';

/**
 * Makes any data table interactively column-resizable via header edge drag handles
 * while keeping column widths in percentages so the table continues to resize
 * smoothly with its container and viewport. Double-clicking any handle resets widths.
 */
@Directive({
  selector: 'table[appResizableTable]',
  standalone: true
})
export class ResizableTableDirective implements AfterViewInit, OnDestroy {
  private readonly tableRef = inject<ElementRef<HTMLTableElement>>(ElementRef);
  private readonly cleanupFns: Array<() => void> = [];
  private activeDragCleanup: (() => void) | null = null;

  ngAfterViewInit(): void {
    if (typeof document === 'undefined') return;
    const table = this.tableRef.nativeElement;
    table.classList.add('resizable-data-table');
    this.attachHandles(table);
  }

  ngOnDestroy(): void {
    this.activeDragCleanup?.();
    this.activeDragCleanup = null;
    for (const fn of this.cleanupFns) {
      fn();
    }
    this.cleanupFns.length = 0;
  }

  resetColumnWidths(): void {
    const table = this.tableRef.nativeElement;
    table.style.tableLayout = '';
    const ths = this.getHeaderCells(table);
    for (const th of ths) {
      th.style.width = '';
    }
  }

  private getHeaderCells(table: HTMLTableElement): HTMLTableCellElement[] {
    const row = table.tHead?.rows?.[0];
    if (!row) return [];
    return Array.from(row.cells);
  }

  private attachHandles(table: HTMLTableElement): void {
    const ths = this.getHeaderCells(table);
    if (ths.length < 2) return;

    // Last divider resizes between the last two columns so all columns stay resizeable inside 100% width
    for (let i = 0; i < ths.length - 1; i++) {
      const th = ths[i];
      if (th.querySelector('.col-resize-handle')) continue;

      const handle = document.createElement('span');
      handle.className = 'col-resize-handle';
      handle.setAttribute('aria-hidden', 'true');
      handle.title = 'Drag to resize column (double-click to reset)';
      th.appendChild(handle);

      const onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        event.preventDefault();
        event.stopPropagation();
        this.startColumnDrag(table, ths, i, handle, event.clientX);
      };

      const onDoubleClick = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        this.resetColumnWidths();
      };

      handle.addEventListener('pointerdown', onPointerDown);
      handle.addEventListener('dblclick', onDoubleClick);

      this.cleanupFns.push(() => {
        handle.removeEventListener('pointerdown', onPointerDown);
        handle.removeEventListener('dblclick', onDoubleClick);
        handle.remove();
      });
    }
  }

  private startColumnDrag(
    table: HTMLTableElement,
    ths: HTMLTableCellElement[],
    colIndex: number,
    handle: HTMLElement,
    startX: number
  ): void {
    const tableWidth = table.getBoundingClientRect().width;
    const leftTh = ths[colIndex];
    const rightTh = ths[colIndex + 1];
    if (tableWidth <= 0 || !leftTh || !rightTh) return;

    // Snapshot all column widths in % so the table keeps scaling proportionally on window resize
    const initialWidthsPx = ths.map((cell) => cell.getBoundingClientRect().width);
    const totalMeasured = initialWidthsPx.reduce((sum, w) => sum + w, 0) || tableWidth;
    const initialPcts = initialWidthsPx.map((w) => (w / totalMeasured) * 100);

    table.style.tableLayout = 'fixed';
    ths.forEach((cell, idx) => {
      cell.style.width = `${initialPcts[idx].toFixed(3)}%`;
    });

    const leftStartPct = initialPcts[colIndex];
    const rightStartPct = initialPcts[colIndex + 1];
    const minPct = Math.min(Math.max(8, (56 / tableWidth) * 100), (leftStartPct + rightStartPct) / 2);

    this.activeDragCleanup?.();
    handle.classList.add('resizing');
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'col-resize';

    const onMove = (moveEvent: PointerEvent) => {
      const deltaPct = ((moveEvent.clientX - startX) / tableWidth) * 100;
      const minDelta = minPct - leftStartPct;
      const maxDelta = rightStartPct - minPct;
      const clampedDelta = Math.max(minDelta, Math.min(maxDelta, deltaPct));

      leftTh.style.width = `${(leftStartPct + clampedDelta).toFixed(3)}%`;
      rightTh.style.width = `${(rightStartPct - clampedDelta).toFixed(3)}%`;
    };

    const cleanup = () => {
      handle.classList.remove('resizing');
      document.body.style.cursor = prevCursor;
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', cleanup);
      document.removeEventListener('pointercancel', cleanup);
      if (this.activeDragCleanup === cleanup) {
        this.activeDragCleanup = null;
      }
    };

    this.activeDragCleanup = cleanup;
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', cleanup);
    document.addEventListener('pointercancel', cleanup);
  }
}
