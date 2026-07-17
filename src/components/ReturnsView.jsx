import { useState, useEffect, useMemo } from 'react';
import { Undo2, Plus, Trash2, Search, PackageX } from 'lucide-react';
import {
  getAllReturns, saveReturn, deleteReturn,
  getAllBills, getAllProducts, getAllBatches, getAllPurchases,
  saveProduct, saveBatch, getProfile,
} from '../store';
import { formatCurrency, getCountryConfig } from '../utils';
import { toast } from './Toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { DatePicker } from '@/components/ui/date-picker';
import { confirm } from '@/components/ui/confirm';

const todayIso = () => new Date().toISOString().slice(0, 10);
const emptyPurchaseForm = { date: todayIso(), supplierName: '', description: '', quantity: '', amount: '', reason: '' };

export default function ReturnsView() {
  const [returns, setReturns] = useState([]);
  const [bills, setBills] = useState([]);
  const [products, setProducts] = useState([]);
  const [batches, setBatches] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [currency, setCurrency] = useState('INR');
  const [tab, setTab] = useState('sales');

  // Sales-return dialog state
  const [salesOpen, setSalesOpen] = useState(false);
  const [billQuery, setBillQuery] = useState('');
  const [selectedBill, setSelectedBill] = useState(null);
  const [returnQty, setReturnQty] = useState({});   // itemId -> qty string
  const [salesReason, setSalesReason] = useState('');
  const [restock, setRestock] = useState(true);

  // Purchase/damaged dialog state
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [pForm, setPForm] = useState({ ...emptyPurchaseForm });

  const load = async () => {
    try {
      const [r, b, p, ba, pu] = await Promise.all([
        getAllReturns(), getAllBills(), getAllProducts(), getAllBatches(), getAllPurchases(),
      ]);
      setReturns(r); setBills(b); setProducts(p); setBatches(ba); setPurchases(pu);
    } catch { toast('Failed to load returns data', 'error'); }
  };

  useEffect(() => {
    load();
    getProfile().then(p => { if (p?.country) setCurrency(getCountryConfig(p.country).currency); }).catch(() => {});
  }, []);

  const salesReturns = useMemo(() => returns.filter(r => r.type === 'sales'), [returns]);
  const purchaseReturns = useMemo(() => returns.filter(r => r.type === 'purchase'), [returns]);
  const salesTotal = useMemo(() => salesReturns.reduce((s, r) => s + (Number(r.amount) || 0), 0), [salesReturns]);
  const purchaseTotalAmt = useMemo(() => purchaseReturns.reduce((s, r) => s + (Number(r.amount) || 0), 0), [purchaseReturns]);

  const knownSuppliers = useMemo(
    () => Array.from(new Set(purchases.map(p => (p.supplierName || '').trim()).filter(Boolean))).sort(),
    [purchases]
  );

  // ---- Sales return ----
  const billMatches = billQuery.trim()
    ? bills.filter(b =>
        (b.invoiceNumber || '').toLowerCase().includes(billQuery.toLowerCase()) ||
        (b.clientName || '').toLowerCase().includes(billQuery.toLowerCase())
      ).slice(0, 8)
    : bills.slice(0, 8);

  const openSales = () => {
    setBillQuery(''); setSelectedBill(null); setReturnQty({}); setSalesReason(''); setRestock(true);
    setSalesOpen(true);
  };

  const pickBill = (bill) => {
    setSelectedBill(bill);
    const init = {};
    (bill.data?.items || []).forEach(it => { init[it.id] = ''; });
    setReturnQty(init);
  };

  const salesItems = selectedBill?.data?.items || [];
  const salesReturnAmount = salesItems.reduce((sum, it) => {
    const q = Number(returnQty[it.id]) || 0;
    return sum + q * (Number(it.rate) || 0);
  }, 0);

  // Restore returned quantity to inventory. Returns true only if a matching
  // product was actually found and updated — older invoices store line items
  // without a productId, so we fall back to an exact (case-insensitive) name
  // match before giving up. Batch-tracked products get a RET- batch; others
  // have their base stock bumped.
  const restockItem = async (item) => {
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) return false;
    let product = item.productId ? products.find(p => p.id === item.productId) : null;
    if (!product) {
      const nm = (item.name || '').trim().toLowerCase();
      product = products.find(p => (p.name || '').trim().toLowerCase() === nm);
    }
    if (!product) return false;
    const hasBatches = batches.some(b => b.productId === product.id);
    if (hasBatches) {
      await saveBatch({
        productId: product.id,
        batchNo: ('RET-' + (item.refInvoice || '')).slice(0, 20) || 'RET',
        expiryDate: '', mrp: Number(item.rate) || 0, purchaseRate: 0, qty,
      });
    } else {
      await saveProduct({ ...product, stock: (Number(product.stock) || 0) + qty });
    }
    return true;
  };

  const saveSalesReturn = async () => {
    if (!selectedBill) { toast('Pick an invoice first', 'warning'); return; }
    const items = salesItems
      .map(it => ({
        name: it.name, productId: it.productId || null,
        quantity: Number(returnQty[it.id]) || 0, rate: Number(it.rate) || 0,
        taxPercent: Number(it.taxPercent) || 0,
      }))
      .filter(it => it.quantity > 0);
    if (items.length === 0) { toast('Enter a return quantity for at least one item', 'warning'); return; }
    // Guard against returning more than was billed.
    for (const it of items) {
      const orig = salesItems.find(s => s.name === it.name);
      if (orig && it.quantity > (Number(orig.quantity) || 0)) {
        toast(`Return qty for "${it.name}" exceeds billed qty`, 'warning'); return;
      }
    }
    try {
      const amount = items.reduce((s, it) => s + it.quantity * it.rate, 0);
      // Restock first so the saved record reflects what really happened — the
      // "restocked" badge must not claim a restore that silently no-op'd.
      let restockedAny = false;
      if (restock) {
        for (const it of items) {
          const ok = await restockItem({ ...it, refInvoice: selectedBill.invoiceNumber });
          restockedAny = restockedAny || ok;
        }
      }
      await saveReturn({
        type: 'sales', date: todayIso(),
        refInvoice: selectedBill.invoiceNumber || selectedBill.id,
        party: selectedBill.clientName || '',
        items, amount, reason: salesReason.trim(), restocked: restock && restockedAny,
        createdAt: new Date().toISOString(),
      });
      if (restock && !restockedAny) {
        toast('Return saved. No matching product found to restock — add stock manually in Inventory.', 'info');
      } else {
        toast(restock ? 'Sales return saved & stock restored' : 'Sales return saved', 'success');
      }
      setSalesOpen(false);
      load();
    } catch { toast('Failed to save return', 'error'); }
  };

  // ---- Purchase / damaged return ----
  const savePurchaseReturn = async () => {
    if (!pForm.supplierName.trim()) { toast('Supplier name is required', 'warning'); return; }
    if (!pForm.description.trim()) { toast('Describe the returned / damaged item', 'warning'); return; }
    try {
      await saveReturn({
        type: 'purchase', date: pForm.date,
        party: pForm.supplierName.trim(),
        items: [{ name: pForm.description.trim(), quantity: Number(pForm.quantity) || 0, rate: 0 }],
        quantity: Number(pForm.quantity) || 0,
        amount: Number(pForm.amount) || 0,
        reason: pForm.reason.trim(),
        createdAt: new Date().toISOString(),
      });
      toast('Purchase / damaged return recorded', 'success');
      setPurchaseOpen(false);
      setPForm({ ...emptyPurchaseForm });
      load();
    } catch { toast('Failed to save return', 'error'); }
  };

  const handleDelete = async (id) => {
    if (!(await confirm({ description: 'Delete this return record? (Stock already restored is not reversed.)', confirmText: 'Delete', variant: 'destructive' }))) return;
    try { await deleteReturn(id); toast('Return deleted', 'success'); load(); }
    catch { toast('Failed to delete', 'error'); }
  };

  const money = (n) => formatCurrency(Number(n) || 0, currency);

  return (
    <div className="dashboard-container">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Returns</h1>
          <p className="text-sm text-muted-foreground">Sales returns (credit notes, auto-restock) and purchase / damaged-goods returns.</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 mb-4">
        <Card><CardContent className="pt-5">
          <p className="text-xs text-muted-foreground">Total Sales Returns</p>
          <p className="text-xl font-semibold text-red-600">{money(salesTotal)}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-5">
          <p className="text-xs text-muted-foreground">Total Purchase / Damaged Returns</p>
          <p className="text-xl font-semibold">{money(purchaseTotalAmt)}</p>
        </CardContent></Card>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <div className="flex items-center justify-between gap-2 mb-3">
          <TabsList>
            <TabsTrigger value="sales">Sales Returns</TabsTrigger>
            <TabsTrigger value="purchase">Purchase / Damaged</TabsTrigger>
          </TabsList>
          {tab === 'sales'
            ? <Button onClick={openSales}><Plus className="size-4" /> New Sales Return</Button>
            : <Button onClick={() => { setPForm({ ...emptyPurchaseForm }); setPurchaseOpen(true); }}><Plus className="size-4" /> New Purchase Return</Button>}
        </div>

        <TabsContent value="sales">
          <Card><CardContent className="pt-5">
            {salesReturns.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-muted-foreground">
                <Undo2 className="size-10" /><p>No sales returns yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Date</TableHead><TableHead>Invoice</TableHead><TableHead>Customer</TableHead>
                    <TableHead>Items</TableHead><TableHead>Reason</TableHead>
                    <TableHead className="text-right">Amount</TableHead><TableHead></TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {salesReturns.map(r => (
                      <TableRow key={r.id}>
                        <TableCell>{r.date}</TableCell>
                        <TableCell className="font-medium">{r.refInvoice}</TableCell>
                        <TableCell>{r.party || '-'}</TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {(r.items || []).map(i => `${i.name} ×${i.quantity}`).join(', ')}
                          {r.restocked && <Badge variant="secondary" className="ml-1 bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">restocked</Badge>}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">{r.reason || '-'}</TableCell>
                        <TableCell className="text-right font-medium">{money(r.amount)}</TableCell>
                        <TableCell><Button variant="ghost" size="icon" className="size-8 text-red-600" onClick={() => handleDelete(r.id)} title="Delete"><Trash2 className="size-4" /></Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="purchase">
          <Card><CardContent className="pt-5">
            {purchaseReturns.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-muted-foreground">
                <PackageX className="size-10" /><p>No purchase / damaged returns yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Date</TableHead><TableHead>Supplier</TableHead><TableHead>Item</TableHead>
                    <TableHead className="text-right">Qty</TableHead><TableHead>Reason</TableHead>
                    <TableHead className="text-right">Amount</TableHead><TableHead></TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {purchaseReturns.map(r => (
                      <TableRow key={r.id}>
                        <TableCell>{r.date}</TableCell>
                        <TableCell className="font-medium">{r.party || '-'}</TableCell>
                        <TableCell className="text-muted-foreground">{(r.items?.[0]?.name) || '-'}</TableCell>
                        <TableCell className="text-right">{r.quantity || r.items?.[0]?.quantity || 0}</TableCell>
                        <TableCell className="text-muted-foreground text-xs">{r.reason || '-'}</TableCell>
                        <TableCell className="text-right font-medium">{money(r.amount)}</TableCell>
                        <TableCell><Button variant="ghost" size="icon" className="size-8 text-red-600" onClick={() => handleDelete(r.id)} title="Delete"><Trash2 className="size-4" /></Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent></Card>
        </TabsContent>
      </Tabs>

      {/* Sales return dialog */}
      <Dialog open={salesOpen} onOpenChange={o => { if (!o) setSalesOpen(false); }}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>New Sales Return</DialogTitle></DialogHeader>
          {!selectedBill ? (
            <div>
              <Label className="mb-1.5 block">Find invoice</Label>
              <div className="relative mb-2">
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input className="pl-8" placeholder="Search by invoice no or customer…" value={billQuery} onChange={e => setBillQuery(e.target.value)} autoFocus />
              </div>
              <div className="max-h-72 overflow-y-auto rounded border">
                {billMatches.length === 0 ? (
                  <p className="p-4 text-center text-sm text-muted-foreground">No invoices found.</p>
                ) : billMatches.map(b => (
                  <button key={b.id} type="button" className="flex w-full items-center justify-between border-b px-3 py-2 text-left text-sm last:border-0 hover:bg-muted"
                    onClick={() => pickBill(b)}>
                    <span><span className="font-medium">{b.invoiceNumber}</span> · {b.clientName || 'No customer'}</span>
                    <span className="text-muted-foreground">{money(b.totalAmount)}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-3 flex items-center justify-between text-sm">
                <span><span className="font-medium">{selectedBill.invoiceNumber}</span> · {selectedBill.clientName || 'No customer'}</span>
                <Button variant="link" className="h-auto p-0" onClick={() => setSelectedBill(null)}>change invoice</Button>
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Item</TableHead><TableHead className="text-right">Billed</TableHead>
                    <TableHead className="text-right">Rate</TableHead><TableHead className="w-28">Return Qty</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {salesItems.map(it => (
                      <TableRow key={it.id}>
                        <TableCell className="font-medium">{it.name}</TableCell>
                        <TableCell className="text-right">{it.quantity} {it.unit || ''}</TableCell>
                        <TableCell className="text-right">{money(it.rate)}</TableCell>
                        <TableCell>
                          <Input type="number" min="0" max={it.quantity} value={returnQty[it.id] ?? ''}
                            onChange={e => setReturnQty(q => ({ ...q, [it.id]: e.target.value }))} placeholder="0" />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <Label className="mb-1.5 block">Reason</Label>
                  <Input value={salesReason} onChange={e => setSalesReason(e.target.value)} placeholder="e.g. wrong item, expired, damaged" />
                </div>
                <label className="flex items-end gap-2 pb-2 text-sm">
                  <input type="checkbox" checked={restock} onChange={e => setRestock(e.target.checked)} />
                  Add returned quantity back to stock
                </label>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Restock adds a <code>RET-</code> batch for batch-tracked items (set its expiry in Inventory) or increases base stock otherwise.
              </p>
              <div className="mt-2 text-right font-medium">Return value: {money(salesReturnAmount)}</div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSalesOpen(false)}>Cancel</Button>
            <Button onClick={saveSalesReturn} disabled={!selectedBill}><Undo2 className="size-4" /> Save Return</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Purchase / damaged return dialog */}
      <Dialog open={purchaseOpen} onOpenChange={o => { if (!o) setPurchaseOpen(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>New Purchase / Damaged Return</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Label className="mb-1.5 block">Supplier / Manufacturer *</Label>
              <Input list="ret-supplier-names" value={pForm.supplierName} onChange={e => setPForm(f => ({ ...f, supplierName: e.target.value }))} placeholder="Type or pick a supplier" />
              <datalist id="ret-supplier-names">{knownSuppliers.map(n => <option key={n} value={n} />)}</datalist>
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Item / Description *</Label>
              <Input value={pForm.description} onChange={e => setPForm(f => ({ ...f, description: e.target.value }))} placeholder="e.g. Amoxicillin 250 — damaged strips" />
            </div>
            <div>
              <Label className="mb-1.5 block">Date</Label>
              <DatePicker value={pForm.date} onChange={v => setPForm(f => ({ ...f, date: v }))} />
            </div>
            <div>
              <Label className="mb-1.5 block">Quantity</Label>
              <Input type="number" min="0" value={pForm.quantity} onChange={e => setPForm(f => ({ ...f, quantity: e.target.value }))} placeholder="0" />
            </div>
            <div>
              <Label className="mb-1.5 block">Amount</Label>
              <Input type="number" min="0" step="any" value={pForm.amount} onChange={e => setPForm(f => ({ ...f, amount: e.target.value }))} placeholder="0.00" />
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Reason</Label>
              <Input value={pForm.reason} onChange={e => setPForm(f => ({ ...f, reason: e.target.value }))} placeholder="e.g. expired, breakage, over-supply" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPurchaseOpen(false)}>Cancel</Button>
            <Button onClick={savePurchaseReturn}><Plus className="size-4" /> Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
