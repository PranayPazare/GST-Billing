import { useState, useEffect, useRef, Fragment } from 'react';
import { Package, Search, Plus, Edit3, Trash2, X, Save, Upload, ScanLine, Layers, ChevronDown, ChevronRight, AlertTriangle } from 'lucide-react';
import { getAllProducts, saveProduct, deleteProduct, getProfile, getStockAlertSettings, getAllBatches, saveBatch, deleteBatch, dispenseStock } from '../store';
import { getAllUnits, getCountryConfig, formatCurrency } from '../utils';
import { toast } from './Toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { confirm } from '@/components/ui/confirm';

const emptyForm = {
  name: '', hsn: '', rate: '', taxPercent: '', unit: 'Nos', stock: '', description: '', barcode: '',
  category: '', generic: '', packPerBox: '', discountPercent: '',
};

// Common pharmacy medicine categories (dosage forms). Free "Other" lets the
// user type anything; the field is optional and never blocks a save.
const MEDICINE_CATEGORIES = [
  'Tablet', 'Capsule', 'Syrup', 'Suspension', 'Injection', 'Ointment', 'Cream',
  'Gel', 'Drops', 'Inhaler', 'Powder', 'Sachet', 'Spray', 'Lotion', 'Suppository',
  'Solution', 'Other',
];

const emptyBatch = { batchNo: '', expiryDate: '', mrp: '', qty: '', purchaseRate: '' };

// Today as YYYY-MM-DD for expiry comparisons (string compare is safe for ISO dates).
const todayStr = () => new Date().toISOString().slice(0, 10);

// Classify a batch by expiry: expired / near (<=90 days) / ok.
function expiryStatus(expiryDate) {
  if (!expiryDate) return { key: 'ok', label: '' };
  const today = todayStr();
  if (String(expiryDate) < today) return { key: 'expired', label: 'Expired' };
  const in90 = new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10);
  if (String(expiryDate) <= in90) return { key: 'near', label: 'Near expiry' };
  return { key: 'ok', label: '' };
}

// Tailwind classes per expiry state (light + dark).
const STATUS_CLASS = {
  expired: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  near: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  ok: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
};

export default function InventoryView() {
  const [products, setProducts] = useState([]);
  const [batches, setBatches] = useState([]);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [units] = useState(getAllUnits());
  const [profileCountry, setProfileCountry] = useState('India');
  const profileCurrency = getCountryConfig(profileCountry).currency;
  const [stockAlerts, setStockAlerts] = useState({ enabled: true, threshold: 5 });

  // Which product's batch panel is expanded (only one at a time).
  const [expandedId, setExpandedId] = useState(null);
  const [batchForm, setBatchForm] = useState({ ...emptyBatch });

  // Scan-to-dispense bar state.
  const [scanCode, setScanCode] = useState('');
  const [scanQty, setScanQty] = useState('1');
  const [scanMatch, setScanMatch] = useState(null);
  const scanRef = useRef(null);

  // Barcode-scanner status. USB scanners are keyboard-wedge devices — the
  // browser can't query "is it plugged in", but a real scan arrives as a
  // rapid keystroke burst (gaps < ~35ms) ending in Enter, which a human can't
  // reproduce. We flag the scanner "connected" once such a burst is seen.
  const [scannerOn, setScannerOn] = useState(false);   // hardware scan detected this session
  const [scanFocused, setScanFocused] = useState(false);
  const keyTimesRef = useRef([]);
  // Feed a keydown into the burst detector; returns true if this Enter closed
  // a scanner-speed burst.
  const trackScanKey = (e) => {
    const now = performance.now();
    if (e.key && e.key.length === 1) {
      const buf = keyTimesRef.current;
      const last = buf[buf.length - 1];
      // A gap > 200ms means a new input session — start the burst window fresh
      // so earlier slow (human) keystrokes don't dilute the average.
      if (last !== undefined && now - last > 200) keyTimesRef.current = [];
      keyTimesRef.current.push(now);
      if (keyTimesRef.current.length > 24) keyTimesRef.current.shift();
    }
    if (e.key === 'Enter') {
      const t = keyTimesRef.current;
      let isBurst = false;
      if (t.length >= 4) {
        let sum = 0;
        for (let i = 1; i < t.length; i++) sum += t[i] - t[i - 1];
        // avg gap < 45ms → machine speed (even fast typists are ~80ms+/char)
        if (sum / (t.length - 1) < 45) isBurst = true;
      }
      keyTimesRef.current = [];
      if (isBurst) setScannerOn(true);
    }
  };

  const loadAll = async () => {
    try {
      const [p, b] = await Promise.all([getAllProducts(), getAllBatches()]);
      setProducts(p);
      setBatches(b);
    } catch {
      toast('Failed to load inventory', 'error');
    }
  };

  useEffect(() => {
    loadAll();
    getProfile().then(p => { if (p?.country) setProfileCountry(p.country); }).catch(() => {});
    getStockAlertSettings().then(setStockAlerts).catch(() => {});
  }, []);

  // ---- Batch helpers -------------------------------------------------
  const batchesFor = (productId) => batches.filter(b => b.productId === productId);

  const stockOf = (product) => {
    const bs = batchesFor(product.id);
    if (bs.length === 0) return Number(product.stock) || 0;
    return bs.reduce((s, b) => s + (Number(b.qty) || 0), 0);
  };

  const fefoBatch = (productId) => {
    const today = todayStr();
    return batchesFor(productId)
      .filter(b => (Number(b.qty) || 0) > 0 && String(b.expiryDate || '9999-12-31') >= today)
      .sort((a, b) => String(a.expiryDate || '9999').localeCompare(String(b.expiryDate || '9999')))[0] || null;
  };

  // ---- Product CRUD --------------------------------------------------
  const filtered = search.trim()
    ? products.filter(p =>
        (p.name || '').toLowerCase().includes(search.toLowerCase()) ||
        (p.hsn || '').toLowerCase().includes(search.toLowerCase()) ||
        (p.barcode || '').toLowerCase().includes(search.toLowerCase()) ||
        (p.generic || '').toLowerCase().includes(search.toLowerCase()) ||
        (p.category || '').toLowerCase().includes(search.toLowerCase())
      )
    : products;

  const openAdd = () => { setForm({ ...emptyForm }); setEditingId(null); setShowForm(true); };

  const openEdit = (product) => {
    setForm({
      name: product.name || '', hsn: product.hsn || '', rate: product.rate || '',
      taxPercent: product.taxPercent || '', unit: product.unit || 'Nos',
      stock: product.stock || '', description: product.description || '', barcode: product.barcode || '',
      category: product.category || '', generic: product.generic || '',
      packPerBox: product.packPerBox ?? '', discountPercent: product.discountPercent ?? '',
    });
    setEditingId(product.id);
    setShowForm(true);
  };

  const closeForm = () => { setShowForm(false); setEditingId(null); setForm({ ...emptyForm }); };

  const handleSave = async () => {
    if (!form.name.trim()) { toast('Product name is required', 'warning'); return; }
    try {
      const product = {
        ...(editingId ? { id: editingId } : {}),
        name: form.name.trim(),
        hsn: form.hsn.trim(),
        barcode: form.barcode.trim(),
        rate: form.rate ? parseFloat(form.rate) : 0,
        taxPercent: form.taxPercent ? parseFloat(form.taxPercent) : 0,
        unit: form.unit,
        stock: form.stock ? parseFloat(form.stock) : 0,
        description: form.description.trim(),
        category: (form.category || '').trim(),
        generic: (form.generic || '').trim(),
        packPerBox: form.packPerBox ? parseFloat(form.packPerBox) : 0,
        discountPercent: form.discountPercent ? parseFloat(form.discountPercent) : 0,
      };
      await saveProduct(product);
      toast(editingId ? 'Product updated' : 'Product added', 'success');
      closeForm();
      loadAll();
    } catch {
      toast('Failed to save product', 'error');
    }
  };

  const handleDelete = async (id) => {
    if (await confirm({ description: 'Delete this product? This cannot be undone.', confirmText: 'Delete', variant: 'destructive' })) {
      try {
        await deleteProduct(id);
        toast('Product deleted', 'success');
        loadAll();
      } catch { toast('Failed to delete', 'error'); }
    }
  };

  const updateField = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

  // ---- Batch add / delete -------------------------------------------
  const toggleExpand = (id) => {
    setExpandedId(prev => (prev === id ? null : id));
    setBatchForm({ ...emptyBatch });
  };

  const handleAddBatch = async (productId) => {
    if (!batchForm.batchNo.trim()) { toast('Batch number is required', 'warning'); return; }
    if (!batchForm.expiryDate) { toast('Expiry date is required', 'warning'); return; }
    if (!batchForm.qty || parseFloat(batchForm.qty) <= 0) { toast('Quantity must be greater than 0', 'warning'); return; }
    try {
      await saveBatch({
        productId,
        batchNo: batchForm.batchNo.trim(),
        expiryDate: batchForm.expiryDate,
        mrp: batchForm.mrp ? parseFloat(batchForm.mrp) : 0,
        purchaseRate: batchForm.purchaseRate ? parseFloat(batchForm.purchaseRate) : 0,
        qty: parseFloat(batchForm.qty),
      });
      toast('Batch added', 'success');
      setBatchForm({ ...emptyBatch });
      loadAll();
    } catch { toast('Failed to add batch', 'error'); }
  };

  const handleDeleteBatch = async (id) => {
    if (await confirm({ description: 'Delete this batch?', confirmText: 'Delete', variant: 'destructive' })) {
      try { await deleteBatch(id); toast('Batch deleted', 'success'); loadAll(); }
      catch { toast('Failed to delete batch', 'error'); }
    }
  };

  // ---- Scan-to-dispense ---------------------------------------------
  const lookup = (raw) => {
    const c = (raw ?? scanCode).trim().toLowerCase();
    if (!c) { setScanMatch(null); return; }
    const match = products.find(p => (p.barcode || '').toLowerCase() === c)
      || products.find(p => (p.name || '').toLowerCase().includes(c));
    setScanMatch(match || null);
    if (!match) toast('No product matches that barcode / name', 'warning');
  };

  const handleDispense = async () => {
    if (!scanMatch) { lookup(); return; }
    const q = parseFloat(scanQty);
    if (!q || q <= 0) { toast('Enter a quantity', 'warning'); return; }
    try {
      const r = await dispenseStock(scanMatch.id, q);
      const lines = r.consumed.map(c => `${c.qtyUsed}× ${c.batchNo} @ ${formatCurrency(c.mrp, profileCurrency)}`).join(', ');
      toast(`Dispensed ${r.dispensedQty} ${scanMatch.name} — ${lines} — Total ${formatCurrency(r.amount, profileCurrency)}`, 'success');
      setScanCode(''); setScanQty('1'); setScanMatch(null);
      scanRef.current?.focus();
      loadAll();
    } catch (e) {
      if (e.status === 409 && e.body) {
        const extra = e.body.expiredBlocked ? ` (${e.body.expiredBlocked} expired, blocked)` : '';
        toast(`Only ${e.body.available} in-date in stock${extra}`, 'error');
      } else {
        toast('Dispense failed', 'error');
      }
    }
  };

  // ---- CSV import (unchanged) ---------------------------------------
  const csvInputRef = useRef(null);
  const parseCSVLine = (line) => {
    const result = []; let current = ''; let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQuotes = !inQuotes; }
      else if (ch === ',' && !inQuotes) { result.push(current); current = ''; }
      else { current += ch; }
    }
    result.push(current);
    return result;
  };
  const handleCSVImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter(l => l.trim());
      if (lines.length < 2) { toast('CSV file is empty or has no data rows', 'warning'); return; }
      const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/['"]/g, ''));
      let imported = 0;
      for (let i = 1; i < lines.length; i++) {
        const values = parseCSVLine(lines[i]);
        if (values.length === 0) continue;
        const row = {};
        headers.forEach((h, idx) => { row[h] = (values[idx] || '').trim(); });
        const name = row.name || row.product || row['product name'] || '';
        if (!name) continue;
        await saveProduct({
          name,
          hsn: row.hsn || row['hsn code'] || row['sac'] || '',
          barcode: row.barcode || row.sku || '',
          rate: row.rate || row.price ? parseFloat(row.rate || row.price) || 0 : 0,
          taxPercent: row.taxpercent || row['tax%'] || row['gst%'] || row['tax'] ? parseFloat(row.taxpercent || row['tax%'] || row['gst%'] || row['tax']) || 0 : 0,
          unit: row.unit || 'Nos',
          stock: row.stock || row.quantity ? parseFloat(row.stock || row.quantity) || 0 : 0,
          description: row.description || '',
        });
        imported++;
      }
      toast(`Imported ${imported} product${imported !== 1 ? 's' : ''}`, 'success');
      loadAll();
    } catch { toast('Failed to parse CSV file', 'error'); }
    if (csvInputRef.current) csvInputRef.current.value = '';
  };

  const scanPreview = scanMatch ? fefoBatch(scanMatch.id) : null;

  return (
    <div className="dashboard-container">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Inventory</h1>
          <p className="text-sm text-muted-foreground">Products, batch &amp; expiry tracking, and counter dispensing</p>
        </div>
        <div className="flex gap-2">
          <input type="file" accept=".csv" ref={csvInputRef} className="hidden" onChange={handleCSVImport} />
          <Button variant="outline" onClick={() => csvInputRef.current?.click()}>
            <Upload className="size-4" /> Import CSV
          </Button>
          <Button onClick={openAdd}>
            <Plus className="size-4" /> Add Product
          </Button>
        </div>
      </div>

      {/* Scan-to-dispense (FEFO, per-batch MRP) */}
      <Card className="mb-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <ScanLine className="size-5" /> Scan / Dispense
            <span className="font-normal text-xs text-muted-foreground">
              &mdash; scan a barcode (or type name), pick qty, dispense oldest-expiry batch first
            </span>
            <span
              className={`ml-auto flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                scannerOn
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'bg-muted text-muted-foreground'
              }`}
              title={scannerOn
                ? 'A hardware barcode scan was detected on this counter.'
                : 'USB scanners act as a keyboard — this turns green automatically the first time you scan a barcode here.'}
            >
              <span className={`size-2 rounded-full ${
                scannerOn ? 'bg-emerald-500' : scanFocused ? 'bg-amber-400 animate-pulse' : 'bg-muted-foreground/40'
              }`} />
              {scannerOn ? 'Scanner connected' : scanFocused ? 'Ready to scan' : 'No scanner detected'}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full sm:w-80">
              <Label className="mb-1.5 block">Barcode / Name</Label>
              <Input
                ref={scanRef}
                value={scanCode}
                placeholder="Scan barcode or type product name"
                onChange={e => { setScanCode(e.target.value); setScanMatch(null); }}
                onKeyDown={e => { trackScanKey(e); if (e.key === 'Enter') { e.preventDefault(); lookup(e.currentTarget.value); } }}
                onFocus={() => setScanFocused(true)}
                onBlur={() => setScanFocused(false)}
                autoFocus
              />
            </div>
            <div className="w-24">
              <Label className="mb-1.5 block">Qty</Label>
              <Input type="number" min="1" value={scanQty} onChange={e => setScanQty(e.target.value)} />
            </div>
            <Button variant="outline" onClick={() => lookup()}>Find</Button>
            <Button onClick={handleDispense} disabled={!scanMatch}>
              <ScanLine className="size-4" /> Dispense
            </Button>
          </div>
          {scanMatch && (
            <div className="mt-3 text-sm">
              <strong>{scanMatch.name}</strong> &middot; on hand: {stockOf(scanMatch)} {scanMatch.unit || ''}
              {scanPreview ? (
                <span> &middot; next batch (FEFO): <strong>{scanPreview.batchNo}</strong> exp {scanPreview.expiryDate},
                  MRP {formatCurrency(Number(scanPreview.mrp) || 0, profileCurrency)}, {scanPreview.qty} left</span>
              ) : (
                <span className="text-red-600"> &middot; no in-date batch available</span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Search */}
      <Card className="mb-6">
        <CardContent className="py-4">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search by name, HSN or barcode..." value={search}
              onChange={e => setSearch(e.target.value)} />
            {search && (
              <button className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => setSearch('')}>
                <X className="size-4" />
              </button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Add/Edit Modal */}
      <Dialog open={showForm} onOpenChange={o => { if (!o) closeForm(); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit Product' : 'Add Product'}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Label className="mb-1.5 block">Brand / Product Name *</Label>
              <Input value={form.name} onChange={e => updateField('name', e.target.value)} placeholder="e.g. Crocin 500mg" />
            </div>
            <div>
              <Label className="mb-1.5 block">Generic Name</Label>
              <Input value={form.generic} onChange={e => updateField('generic', e.target.value)} placeholder="e.g. Paracetamol" />
            </div>
            <div>
              <Label className="mb-1.5 block">Category</Label>
              <Select value={form.category || undefined} onValueChange={v => updateField('category', v)}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select…" /></SelectTrigger>
                <SelectContent>
                  {form.category && !MEDICINE_CATEGORIES.includes(form.category) && (
                    <SelectItem value={form.category}>{form.category}</SelectItem>
                  )}
                  {MEDICINE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block">Barcode / SKU</Label>
              <Input value={form.barcode} onChange={e => updateField('barcode', e.target.value)} placeholder="Scan or type code" />
            </div>
            <div>
              <Label className="mb-1.5 block">HSN / SAC Code</Label>
              <Input value={form.hsn} onChange={e => updateField('hsn', e.target.value)} placeholder="e.g. 3004" />
            </div>
            <div>
              <Label className="mb-1.5 block">Rate (fallback price)</Label>
              <Input type="number" min="0" value={form.rate} onChange={e => updateField('rate', e.target.value)} placeholder="0.00" />
            </div>
            <div>
              <Label className="mb-1.5 block">GST %</Label>
              <Input type="number" min="0" max="28" value={form.taxPercent} onChange={e => updateField('taxPercent', e.target.value)} placeholder="12" />
            </div>
            <div>
              <Label className="mb-1.5 block">Unit</Label>
              <Select value={form.unit} onValueChange={v => updateField('unit', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {form.unit && !units.some(u => u.label === form.unit) && (
                    <SelectItem value={form.unit}>{form.unit}</SelectItem>
                  )}
                  {units.map(u => <SelectItem key={u.label} value={u.label}>{u.label}{u.custom ? ' ★' : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block">Stock (only if no batches)</Label>
              <Input type="number" min="0" value={form.stock} onChange={e => updateField('stock', e.target.value)} placeholder="0" />
            </div>
            <div>
              <Label className="mb-1.5 block">Leaf / Strip per Box</Label>
              <Input type="number" min="0" value={form.packPerBox} onChange={e => updateField('packPerBox', e.target.value)} placeholder="e.g. 10" />
            </div>
            <div>
              <Label className="mb-1.5 block">Default Discount %</Label>
              <Input type="number" min="0" max="100" value={form.discountPercent} onChange={e => updateField('discountPercent', e.target.value)} placeholder="0" />
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Description (optional)</Label>
              <Input value={form.description} onChange={e => updateField('description', e.target.value)} placeholder="Brief description..." />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Tip: once saved, expand the product row to add batches with expiry &amp; MRP. Batch stock overrides the flat Stock field.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={closeForm}>Cancel</Button>
            <Button onClick={handleSave}>
              <Save className="size-4" /> {editingId ? 'Update' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Product Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Products &amp; Batches</CardTitle>
        </CardHeader>
        <CardContent>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
              <Package className="size-12" />
              <p>{products.length === 0 ? 'No products yet. Add your first product.' : 'No products match your search.'}</p>
              {products.length === 0 && (
                <Button onClick={openAdd}><Plus className="size-4" /> Add Product</Button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8"></TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Barcode</TableHead>
                    <TableHead>HSN</TableHead>
                    <TableHead>GST %</TableHead>
                    <TableHead>Disc %</TableHead>
                    <TableHead>Unit</TableHead>
                    <TableHead>Stock</TableHead>
                    <TableHead>Batches</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map(product => {
                    const bs = batchesFor(product.id);
                    const total = stockOf(product);
                    const hasExpired = bs.some(b => expiryStatus(b.expiryDate).key === 'expired' && Number(b.qty) > 0);
                    const hasNear = bs.some(b => expiryStatus(b.expiryDate).key === 'near' && Number(b.qty) > 0);
                    const isOpen = expandedId === product.id;
                    const low = stockAlerts.enabled !== false && total > 0 && total <= Number(stockAlerts.threshold ?? 5);
                    return (
                      <Fragment key={product.id}>
                        <TableRow>
                          <TableCell>
                            <Button variant="ghost" size="icon" className="size-7" onClick={() => toggleExpand(product.id)} title="Batches">
                              {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                            </Button>
                          </TableCell>
                          <TableCell className="font-medium" title={product.generic ? `Generic: ${product.generic}` : (product.description || '')}>
                            {product.name}
                            {product.generic && <span className="block text-xs text-muted-foreground">{product.generic}</span>}
                          </TableCell>
                          <TableCell className="text-muted-foreground">{product.category || '-'}</TableCell>
                          <TableCell className="text-muted-foreground">{product.barcode || '-'}</TableCell>
                          <TableCell className="text-muted-foreground">{product.hsn || '-'}</TableCell>
                          <TableCell>{product.taxPercent ? `${product.taxPercent}%` : '-'}</TableCell>
                          <TableCell className="text-muted-foreground">{product.discountPercent ? `${product.discountPercent}%` : '-'}</TableCell>
                          <TableCell className="text-muted-foreground">{product.unit || 'Nos'}</TableCell>
                          <TableCell>
                            {total <= 0 ? (
                              <span className="font-semibold text-red-600">Out of Stock</span>
                            ) : low ? (
                              <span className="font-semibold text-amber-600">{total}</span>
                            ) : total}
                          </TableCell>
                          <TableCell>
                            <span className="flex items-center gap-1">
                              <Layers className="size-3.5" /> {bs.length}
                              {hasExpired && <AlertTriangle className="size-3.5 text-red-600" title="Has expired stock" />}
                              {!hasExpired && hasNear && <AlertTriangle className="size-3.5 text-amber-600" title="Has near-expiry stock" />}
                            </span>
                          </TableCell>
                          <TableCell>
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="icon" className="size-7 text-blue-600" onClick={() => openEdit(product)} title="Edit">
                                <Edit3 className="size-4" />
                              </Button>
                              <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => handleDelete(product.id)} title="Delete">
                                <Trash2 className="size-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                        {isOpen && (
                          <TableRow className="bg-muted/40 hover:bg-muted/40">
                            <TableCell colSpan={11}>
                              <div className="p-1">
                                <div className="mb-2 font-semibold">Batches &mdash; {product.name}</div>
                                {bs.length === 0 ? (
                                  <p className="my-2 text-sm text-muted-foreground">No batches yet. Add one below.</p>
                                ) : (
                                  <Table className="mb-3">
                                    <TableHeader>
                                      <TableRow>
                                        <TableHead>Batch No</TableHead><TableHead>Expiry</TableHead><TableHead>MRP</TableHead>
                                        <TableHead>Purchase</TableHead><TableHead>Qty</TableHead><TableHead>Status</TableHead><TableHead></TableHead>
                                      </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                      {[...bs].sort((a, b) => String(a.expiryDate).localeCompare(String(b.expiryDate))).map(b => {
                                        const st = expiryStatus(b.expiryDate);
                                        return (
                                          <TableRow key={b.id}>
                                            <TableCell className="font-medium">{b.batchNo}</TableCell>
                                            <TableCell><Badge variant="secondary" className={STATUS_CLASS[st.key]}>{b.expiryDate}</Badge></TableCell>
                                            <TableCell>{formatCurrency(Number(b.mrp) || 0, profileCurrency)}</TableCell>
                                            <TableCell className="text-muted-foreground">{b.purchaseRate ? formatCurrency(Number(b.purchaseRate), profileCurrency) : '-'}</TableCell>
                                            <TableCell>{b.qty}</TableCell>
                                            <TableCell>
                                              <Badge variant="secondary" className={STATUS_CLASS[st.key]}>{st.label || 'OK'}</Badge>
                                            </TableCell>
                                            <TableCell>
                                              <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => handleDeleteBatch(b.id)} title="Delete batch">
                                                <Trash2 className="size-3.5" />
                                              </Button>
                                            </TableCell>
                                          </TableRow>
                                        );
                                      })}
                                    </TableBody>
                                  </Table>
                                )}
                                {/* Add batch (acts as a mini goods-receipt) */}
                                <div className="flex flex-wrap items-end gap-2">
                                  <div className="w-32">
                                    <Label className="mb-1.5 block">Batch No *</Label>
                                    <Input value={batchForm.batchNo} onChange={e => setBatchForm(f => ({ ...f, batchNo: e.target.value }))} placeholder="e.g. B2405" />
                                  </div>
                                  <div className="w-40">
                                    <Label className="mb-1.5 block">Expiry *</Label>
                                    <DatePicker value={batchForm.expiryDate} onChange={v => setBatchForm(f => ({ ...f, expiryDate: v }))} />
                                  </div>
                                  <div className="w-24">
                                    <Label className="mb-1.5 block">MRP</Label>
                                    <Input type="number" min="0" value={batchForm.mrp} onChange={e => setBatchForm(f => ({ ...f, mrp: e.target.value }))} placeholder="0.00" />
                                  </div>
                                  <div className="w-24">
                                    <Label className="mb-1.5 block">Purchase</Label>
                                    <Input type="number" min="0" value={batchForm.purchaseRate} onChange={e => setBatchForm(f => ({ ...f, purchaseRate: e.target.value }))} placeholder="0.00" />
                                  </div>
                                  <div className="w-20">
                                    <Label className="mb-1.5 block">Qty *</Label>
                                    <Input type="number" min="1" value={batchForm.qty} onChange={e => setBatchForm(f => ({ ...f, qty: e.target.value }))} placeholder="0" />
                                  </div>
                                  <Button onClick={() => handleAddBatch(product.id)}>
                                    <Plus className="size-4" /> Add Batch
                                  </Button>
                                </div>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
