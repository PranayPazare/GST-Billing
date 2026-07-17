import { useState, useEffect, lazy, Suspense } from 'react';
import { ShoppingCart, Plus, Edit3, Trash2, Search, X, Save, Download, Wand2 } from 'lucide-react';
import HelpButton from './HelpButton';
import { getAllPurchases, savePurchase, deletePurchase } from '../store';
import { formatCurrency, calculateRoundOff, getFYOptions } from '../utils';
import { toast } from './Toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { confirm } from '@/components/ui/confirm';

// v1.10.22 — Purchase-bill OCR modal. Lazy-loaded because tesseract.js is
// ~2MB gzipped; we only pay the download cost when the user actually
// opens the OCR flow.
const BillOCR = lazy(() => import('./BillOCR'));

const PAYMENT_STATUSES = ['Unpaid', 'Paid', 'Partial'];

// cessPercent added in v1.6.8 (P1 #16) — suppliers of tobacco / aerated
// drinks / motor vehicles / coal charge GST + Cess. Without a slot for it,
// we couldn't reclaim ITC on the cess in GSTR-3B Table 4(A).
const emptyItem = { name: '', hsn: '', quantity: 1, rate: 0, taxPercent: 18, cessPercent: 0 };

const emptyForm = {
  date: new Date().toISOString().split('T')[0],
  supplierName: '',
  supplierGstin: '',
  invoiceNumber: '',
  items: [{ ...emptyItem }],
  paymentStatus: 'Unpaid',
  interstate: false, // true ⇒ supplier charged IGST; false ⇒ CGST + SGST. Routes ITC correctly in GSTR-3B.
  applyRoundOff: false, // off by default — purchase bill totals are usually pre-rounded by the supplier. Users with suppliers that don't pre-round can opt in here.
  note: '',
};

function calcItemTax(item) {
  const amount = (item.quantity || 0) * (item.rate || 0);
  const tax = (amount * (item.taxPercent || 0)) / 100;
  const cess = (amount * (Number(item.cessPercent) || 0)) / 100;
  return { amount, tax, cess, total: amount + tax + cess };
}

function calcPurchaseTotal(items, applyRoundOff = false) {
  const raw = (items || []).reduce((acc, item) => {
    const { amount, tax, cess, total } = calcItemTax(item);
    return {
      taxable: acc.taxable + amount,
      tax: acc.tax + tax,
      cess: acc.cess + cess,
      total: acc.total + total,
    };
  }, { taxable: 0, tax: 0, cess: 0, total: 0 });
  // Round-off is applied to the GRAND total (taxable + tax + cess). Stored
  // as a separate line so GSTR-3B input tax credit reflects the supplier's
  // actual tax amount, not a rounded version.
  const roundOff = applyRoundOff ? calculateRoundOff(raw.total) : 0;
  return { ...raw, roundOff, finalTotal: raw.total + roundOff };
}

// v1.10.6 — audit L4: local copy removed, imported from utils above.

const TAX_OPTIONS = ['0', '0.1', '0.25', '3', '5', '12', '18', '28'];

export default function PurchaseBills() {
  const [purchases, setPurchases] = useState([]);
  const [search, setSearch] = useState('');
  const [fyFilter, setFyFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ ...emptyForm, items: [{ ...emptyItem }] });
  // v1.10.22 — OCR modal state.
  const [showOCR, setShowOCR] = useState(false);
  const applyOCR = (extracted) => {
    // Open the purchase form (add mode) pre-filled with what OCR gave us.
    // Line items stay empty — user fills them manually since bill layouts
    // are too variable to auto-parse reliably.
    setEditingId(null);
    setForm({
      ...emptyForm,
      date: extracted.date || emptyForm.date,
      supplierName: extracted.supplierName || '',
      supplierGstin: extracted.supplierGstin || '',
      invoiceNumber: extracted.invoiceNumber || '',
      // If the OCR-extracted grand total is non-zero, seed a single line at
      // that amount so the totals row shows a reasonable number until the
      // user breaks it out into real items.
      items: extracted.grandTotal > 0
        ? [{ name: 'From OCR — split into real items', hsn: '', quantity: 1, rate: extracted.grandTotal, taxPercent: 0, cessPercent: 0 }]
        : [{ ...emptyItem }],
    });
    setShowForm(true);
    toast('OCR values loaded — please review, then break the total into line items with correct GST.', 'info');
  };

  const fyOptions = getFYOptions();

  const loadPurchases = async () => {
    try {
      setPurchases(await getAllPurchases());
    } catch {
      toast('Failed to load purchases', 'error');
    }
  };

  useEffect(() => {
    if (fyOptions[0]) setFyFilter(fyOptions[0].value);
    loadPurchases();
  }, []);

  const filtered = purchases.filter(p => {
    if (search.trim()) {
      const q = search.toLowerCase();
      if (!(p.supplierName || '').toLowerCase().includes(q) &&
          !(p.invoiceNumber || '').toLowerCase().includes(q) &&
          !(p.supplierGstin || '').toLowerCase().includes(q)) return false;
    }
    if (fyFilter) {
      const fy = fyOptions.find(f => f.value === fyFilter);
      if (fy && p.date) {
        if (p.date < fy.from || p.date > fy.to) return false;
      }
    }
    return true;
  });

  const totalStats = filtered.reduce((acc, p) => {
    const t = calcPurchaseTotal(p.items, !!p.applyRoundOff);
    return { taxable: acc.taxable + t.taxable, tax: acc.tax + t.tax, total: acc.total + t.finalTotal };
  }, { taxable: 0, tax: 0, total: 0 });

  const openAdd = () => {
    setForm({ ...emptyForm, items: [{ ...emptyItem }] });
    setEditingId(null);
    setShowForm(true);
  };

  const openEdit = (purchase) => {
    setForm({
      date: purchase.date || '',
      supplierName: purchase.supplierName || '',
      supplierGstin: purchase.supplierGstin || '',
      invoiceNumber: purchase.invoiceNumber || '',
      items: purchase.items && purchase.items.length > 0 ? purchase.items.map(i => ({ ...i })) : [{ ...emptyItem }],
      paymentStatus: purchase.paymentStatus || 'Unpaid',
      interstate: !!purchase.interstate,
      // Detect round-off from older entries: if roundOff field exists and is
      // non-zero, treat applyRoundOff as on. Older entries without the field
      // just default to off — they won't suddenly change totals on re-save.
      applyRoundOff: !!purchase.applyRoundOff || (typeof purchase.roundOff === 'number' && purchase.roundOff !== 0),
      note: purchase.note || '',
    });
    setEditingId(purchase.id);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm({ ...emptyForm, items: [{ ...emptyItem }] });
  };

  const handleSave = async () => {
    if (!form.supplierName.trim()) { toast('Supplier name is required', 'warning'); return; }
    if (!form.invoiceNumber.trim()) { toast('Invoice number is required', 'warning'); return; }
    try {
      const totals = calcPurchaseTotal(form.items, form.applyRoundOff);
      const purchase = {
        ...(editingId ? { id: editingId } : {}),
        date: form.date,
        supplierName: form.supplierName.trim(),
        supplierGstin: form.supplierGstin.trim(),
        invoiceNumber: form.invoiceNumber.trim(),
        items: form.items.map(i => ({
          name: (i.name || '').trim(),
          hsn: (i.hsn || '').trim(),
          quantity: parseFloat(i.quantity) || 0,
          rate: parseFloat(i.rate) || 0,
          taxPercent: parseFloat(i.taxPercent) || 0,
          cessPercent: parseFloat(i.cessPercent) || 0,
        })),
        // totalAmount is the grand total INCLUDING round-off so the table
        // sum and GSTR-3B reconciliation both reflect what the supplier
        // actually charged. roundOff stored separately for audit clarity.
        totalAmount: totals.finalTotal,
        totalTax: totals.tax,
        taxableAmount: totals.taxable,
        applyRoundOff: !!form.applyRoundOff,
        roundOff: totals.roundOff,
        paymentStatus: form.paymentStatus,
        interstate: !!form.interstate,
        note: form.note.trim(),
      };
      await savePurchase(purchase);
      toast(editingId ? 'Purchase updated' : 'Purchase added', 'success');
      closeForm();
      loadPurchases();
    } catch {
      toast('Failed to save purchase', 'error');
    }
  };

  const handleDelete = async (id) => {
    if (await confirm({ description: 'Delete this purchase bill?', confirmText: 'Delete', variant: 'destructive' })) {
      try {
        await deletePurchase(id);
        toast('Purchase deleted', 'success');
        loadPurchases();
      } catch {
        toast('Failed to delete', 'error');
      }
    }
  };

  const updateField = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

  const updateItem = (index, field, value) => {
    setForm(prev => {
      const items = [...prev.items];
      items[index] = { ...items[index], [field]: value };
      return { ...prev, items };
    });
  };

  const addItem = () => {
    // Tag the new row so we can focus its first input after React renders.
    // Tab → Enter on the Add Item button now keeps the user in keyboard
    // flow instead of forcing a mouse click on the empty row.
    const focusKey = 'new-' + Date.now();
    setForm(prev => ({ ...prev, items: [...prev.items, { ...emptyItem, _focusKey: focusKey }] }));
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-focus-key="${focusKey}"] input`);
      if (el) el.focus();
    });
  };

  const removeItem = (index) => {
    if (form.items.length <= 1) return;
    setForm(prev => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  };

  const exportCSV = () => {
    if (filtered.length === 0) { toast('No purchases to export', 'warning'); return; }
    const headers = ['Date', 'Supplier', 'GSTIN', 'Invoice No', 'Taxable Amount', 'Tax', 'Round-off', 'Total', 'Status', 'Note'];
    const escape = (v) => { const s = String(v ?? ''); return s.includes(',') || s.includes('"') ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = [headers.map(escape).join(',')];
    filtered.forEach(p => {
      const t = calcPurchaseTotal(p.items, !!p.applyRoundOff);
      lines.push([p.date, p.supplierName, p.supplierGstin, p.invoiceNumber, t.taxable.toFixed(2), t.tax.toFixed(2), t.roundOff.toFixed(2), t.finalTotal.toFixed(2), p.paymentStatus, p.note].map(escape).join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'purchases.csv'; a.click();
    URL.revokeObjectURL(url);
    toast('Purchases CSV downloaded', 'success');
  };

  const formTotals = calcPurchaseTotal(form.items, form.applyRoundOff);

  return (
    <div className="dashboard-container">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex items-center gap-1.5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Purchase Bills</h1>
            <p className="text-sm text-muted-foreground">Track supplier invoices for ITC claims in GSTR-3B</p>
          </div>
          <HelpButton title="Purchase Bills — how to use">
            <ul style={{ paddingLeft: '1.1rem', margin: 0 }}>
              <li><strong>Add Purchase</strong> — record every supplier tax invoice you receive. The GST paid becomes your ITC (input tax credit) in GSTR-3B.</li>
              <li><strong>Import from image (OCR)</strong> — snap the supplier's invoice with your phone. The app extracts supplier GSTIN, invoice number, date, and grand total. Line items still need manual entry (bill layouts vary too much for reliable auto-parsing).</li>
              <li><strong>Interstate toggle</strong> — flip ON when the supplier is in a different state (they charged IGST) so ITC routes correctly.</li>
              <li><strong>Payment status</strong> — Unpaid / Partial / Paid drives the "amount payable to suppliers" report.</li>
              <li><strong>Export CSV</strong> — hand to your CA at return time.</li>
            </ul>
          </HelpButton>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportCSV}><Download className="size-4" /> Export CSV</Button>
          <Button variant="outline" onClick={() => setShowOCR(true)} title="Extract fields from a bill photo/scan">
            <Wand2 className="size-4" /> Import from image (OCR)
          </Button>
          <Button onClick={openAdd}><Plus className="size-4" /> Add Purchase</Button>
        </div>
      </div>

      {/* v1.10.22 — Bill OCR modal (tesseract.js, lazy-loaded). */}
      {showOCR && (
        <Suspense fallback={<div className="modal-overlay"><div className="modal-content" style={{ maxWidth: 320, textAlign: 'center' }}>Loading OCR…</div></div>}>
          <BillOCR onClose={() => setShowOCR(false)} onExtracted={applyOCR} />
        </Suspense>
      )}

      {/* Stats */}
      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <div className="stat-card">
          <div className="stat-icon stat-icon-purple"><ShoppingCart size={22} /></div>
          <div><p className="stat-label">Total Purchases</p><h2 className="stat-value stat-value-purple">{formatCurrency(totalStats.total)}</h2></div>
        </div>
        <div className="stat-card">
          <div className="stat-icon stat-icon-green"><ShoppingCart size={22} /></div>
          <div><p className="stat-label">GST (ITC Eligible)</p><h2 className="stat-value stat-value-green">{formatCurrency(totalStats.tax)}</h2></div>
        </div>
        <div className="stat-card">
          <div className="stat-icon stat-icon-blue"><ShoppingCart size={22} /></div>
          <div><p className="stat-label">Entries</p><h2 className="stat-value">{filtered.length}</h2></div>
        </div>
      </div>

      {/* Filters */}
      <Card className="mb-6">
        <CardContent className="py-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search supplier, invoice..." value={search}
                onChange={e => setSearch(e.target.value)} />
            </div>
            <Select value={fyFilter} onValueChange={setFyFilter}>
              <SelectTrigger className="w-full sm:w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                {fyOptions.map(fy => <SelectItem key={fy.value} value={fy.value}>{fy.label}</SelectItem>)}
              </SelectContent>
            </Select>
            {search && (
              <Button variant="ghost" size="icon" className="size-7" onClick={() => setSearch('')}><X className="size-4" /></Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Add/Edit Modal */}
      <Dialog open={showForm} onOpenChange={o => { if (!o) closeForm(); }}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit Purchase Bill' : 'Add Purchase Bill'}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="mb-1.5 block">Date *</Label>
              <DatePicker value={form.date} onChange={v => updateField('date', v)} />
            </div>
            <div>
              <Label className="mb-1.5 block">Payment Status</Label>
              <Select value={form.paymentStatus} onValueChange={v => updateField('paymentStatus', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block">Supplier Name *</Label>
              <Input value={form.supplierName}
                onChange={e => updateField('supplierName', e.target.value)} placeholder="Vendor / Supplier name" />
            </div>
            <div>
              <Label className="mb-1.5 block">Supplier GSTIN</Label>
              <Input value={form.supplierGstin}
                onChange={e => updateField('supplierGstin', e.target.value)} placeholder="15-digit GSTIN" maxLength={15} />
            </div>
            <div>
              <Label className="mb-1.5 block">Invoice Number *</Label>
              <Input value={form.invoiceNumber}
                onChange={e => updateField('invoiceNumber', e.target.value)} placeholder="Supplier invoice no." />
            </div>
            <div>
              <Label className="mb-1.5 block">Note (optional)</Label>
              <Input value={form.note}
                onChange={e => updateField('note', e.target.value)} placeholder="Any note..." />
            </div>
            <div className="col-span-2">
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={!!form.interstate}
                  onChange={e => updateField('interstate', e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: 'var(--primary)' }} />
                <span>
                  <strong>Inter-state purchase</strong> — supplier charged IGST (different state)
                  <span className="text-muted-foreground" style={{ fontSize: '0.72rem', display: 'block' }}>
                    Routes ITC to IGST in GSTR-3B instead of CGST + SGST. Tip: first 2 digits of supplier GSTIN = their state code.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Items */}
          <h4 style={{ marginTop: '1rem', marginBottom: '0.5rem', fontWeight: 600, fontSize: '0.9rem' }}>Items</h4>
          {form.items.map((item, idx) => (
            <div key={idx} data-focus-key={item._focusKey} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div style={{ flex: 2, margin: 0 }}>
                {idx === 0 && <Label className="mb-1.5 block">Name</Label>}
                <Input value={item.name}
                  onChange={e => updateItem(idx, 'name', e.target.value)} placeholder="Item name" />
              </div>
              <div style={{ flex: 1, margin: 0 }}>
                {idx === 0 && <Label className="mb-1.5 block">HSN</Label>}
                <Input value={item.hsn}
                  onChange={e => updateItem(idx, 'hsn', e.target.value)} placeholder="HSN" />
              </div>
              <div style={{ flex: 0.7, margin: 0 }}>
                {idx === 0 && <Label className="mb-1.5 block">Qty</Label>}
                {/* v1.6.8 (P2 #30): decimal quantity for 2.5 kg / 0.5 hr / etc. */}
                <Input type="number" value={item.quantity} min="0" step="any"
                  onChange={e => updateItem(idx, 'quantity', e.target.value)} />
              </div>
              <div style={{ flex: 1, margin: 0 }}>
                {idx === 0 && <Label className="mb-1.5 block">Rate</Label>}
                <Input type="number" value={item.rate} min="0" step="any"
                  onChange={e => updateItem(idx, 'rate', e.target.value)} />
              </div>
              <div style={{ flex: 0.75, margin: 0 }}>
                {idx === 0 && <Label className="mb-1.5 block">Tax %</Label>}
                {/* v1.6.8 (P2 #29): "Other…" for jeweller 3% / diamond 0.25% /
                     agriculture 0.1% and any bespoke rate. */}
                <Select value={
                  TAX_OPTIONS.includes(String(item.taxPercent)) ? String(item.taxPercent) : '__custom__'
                } onValueChange={v => {
                  if (v === '__custom__') {
                    const val = window.prompt('Custom tax rate (%):', String(item.taxPercent || 0));
                    const n = parseFloat(val);
                    if (Number.isFinite(n) && n >= 0 && n <= 100) updateItem(idx, 'taxPercent', n);
                  } else {
                    updateItem(idx, 'taxPercent', v);
                  }
                }}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">0%</SelectItem>
                    <SelectItem value="0.1">0.1%</SelectItem>
                    <SelectItem value="0.25">0.25%</SelectItem>
                    <SelectItem value="3">3%</SelectItem>
                    <SelectItem value="5">5%</SelectItem>
                    <SelectItem value="12">12%</SelectItem>
                    <SelectItem value="18">18%</SelectItem>
                    <SelectItem value="28">28%</SelectItem>
                    <SelectItem value="__custom__">Other…{TAX_OPTIONS.includes(String(item.taxPercent)) ? '' : ` (${item.taxPercent}%)`}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div style={{ flex: 0.7, margin: 0 }}>
                {idx === 0 && <Label className="mb-1.5 block" title="Compensation Cess — for tobacco, aerated, motor vehicles, coal, etc.">Cess %</Label>}
                <Input type="number" value={item.cessPercent ?? 0} min="0" step="any"
                  onChange={e => updateItem(idx, 'cessPercent', e.target.value)} />
              </div>
              <div style={{ flex: '0 0 auto' }}>
                {form.items.length > 1 && (
                  <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => removeItem(idx)} title="Remove"><Trash2 className="size-4" /></Button>
                )}
              </div>
            </div>
          ))}
          <div>
            <Button variant="outline" size="sm" onClick={addItem}><Plus className="size-4" /> Add Item</Button>
          </div>

          <div className="mt-4 rounded-lg bg-muted p-3 text-sm">
            <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <span>Taxable: <strong>{formatCurrency(formTotals.taxable)}</strong></span>
              <span>Tax: <strong>{formatCurrency(formTotals.tax)}</strong></span>
              {formTotals.cess > 0 && (
                <span>Cess: <strong>{formatCurrency(formTotals.cess)}</strong></span>
              )}
              {form.applyRoundOff && (
                <span className="text-muted-foreground">
                  Round-off: <strong>{(formTotals.roundOff >= 0 ? '+' : '') + formatCurrency(formTotals.roundOff)}</strong>
                </span>
              )}
              <span>Total: <strong>{formatCurrency(formTotals.finalTotal)}</strong></span>
            </div>
            <label className="text-muted-foreground" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.78rem', cursor: 'pointer', marginTop: '0.6rem' }}>
              <input type="checkbox" checked={!!form.applyRoundOff}
                onChange={e => updateField('applyRoundOff', e.target.checked)}
                style={{ width: 14, height: 14, accentColor: 'var(--primary)' }} />
              <span>
                <strong>Apply round-off</strong> — round the grand total to the nearest rupee.
                Use when the supplier's bill is rounded (e.g. ₹1,234.56 → ₹1,235). Off by default —
                most suppliers' totals already match what's calculated from line items.
              </span>
            </label>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={closeForm}>Cancel</Button>
            <Button onClick={handleSave}><Save className="size-4" /> {editingId ? 'Update' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Purchase Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Purchase Records</CardTitle>
        </CardHeader>
        <CardContent>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
              <ShoppingCart className="size-12" />
              <p>{purchases.length === 0 ? 'No purchase bills recorded yet.' : 'No purchases match your filters.'}</p>
              {purchases.length === 0 && <Button onClick={openAdd}><Plus className="size-4" /> Add Purchase</Button>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table style={{ minWidth: '800px' }}>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Supplier</TableHead>
                    <TableHead>GSTIN</TableHead>
                    <TableHead>Invoice No</TableHead>
                    <TableHead className="text-right">Taxable</TableHead>
                    <TableHead className="text-right">Tax</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map(p => {
                    const t = calcPurchaseTotal(p.items, !!p.applyRoundOff);
                    return (
                      <TableRow key={p.id}>
                        <TableCell className="text-muted-foreground">{p.date ? new Date(p.date).toLocaleDateString('en-IN') : ''}</TableCell>
                        <TableCell className="font-medium">{p.supplierName}</TableCell>
                        <TableCell className="text-muted-foreground" style={{ fontSize: '0.78rem' }}>{p.supplierGstin || '-'}</TableCell>
                        <TableCell><Badge variant="secondary" className="font-mono">{p.invoiceNumber}</Badge></TableCell>
                        <TableCell className="text-right">{formatCurrency(t.taxable)}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{formatCurrency(t.tax)}</TableCell>
                        <TableCell className="text-right font-bold">{formatCurrency(t.finalTotal)}</TableCell>
                        <TableCell>
                          <Badge variant="secondary" style={{
                            background: p.paymentStatus === 'Paid' ? '#ecfdf5' : p.paymentStatus === 'Partial' ? '#f5f3ff' : '#fffbeb',
                            color: p.paymentStatus === 'Paid' ? '#059669' : p.paymentStatus === 'Partial' ? '#8b5cf6' : '#f59e0b',
                          }}>{p.paymentStatus || 'Unpaid'}</Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <Button variant="ghost" size="icon" className="size-7 text-blue-600" onClick={() => openEdit(p)} title="Edit"><Edit3 className="size-4" /></Button>
                            <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => handleDelete(p.id)} title="Delete"><Trash2 className="size-4" /></Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={4} className="font-bold">Total</TableCell>
                    <TableCell className="text-right font-bold">{formatCurrency(totalStats.taxable)}</TableCell>
                    <TableCell className="text-right font-bold">{formatCurrency(totalStats.tax)}</TableCell>
                    <TableCell className="text-right font-bold">{formatCurrency(totalStats.total)}</TableCell>
                    <TableCell colSpan={2}></TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
