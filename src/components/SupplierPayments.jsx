import { useState, useEffect, useMemo } from 'react';
import { HandCoins, Plus, Trash2, Search, FileText } from 'lucide-react';
import { getAllPurchases, getAllSupplierPayments, saveSupplierPayment, deleteSupplierPayment, getProfile } from '../store';
import { formatCurrency, getCountryConfig } from '../utils';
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

const PAYMENT_MODES = ['Bank Transfer', 'UPI', 'Cash', 'Cheque', 'Card', 'Other'];
const todayIso = () => new Date().toISOString().slice(0, 10);

// Total of a single purchase bill from its line items (taxable + GST + cess).
// Purchase records store raw items only, so we recompute here to mirror the
// PurchaseBills register totals.
function purchaseTotal(purchase) {
  return (purchase.items || []).reduce((sum, it) => {
    const amount = (Number(it.quantity) || 0) * (Number(it.rate) || 0);
    const tax = amount * (Number(it.taxPercent) || 0) / 100;
    const cess = amount * (Number(it.cessPercent) || 0) / 100;
    return sum + amount + tax + cess;
  }, 0);
}

const emptyForm = {
  date: todayIso(), supplierName: '', amount: '', mode: 'Bank Transfer', reference: '', note: '',
};

export default function SupplierPayments() {
  const [purchases, setPurchases] = useState([]);
  const [payments, setPayments] = useState([]);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [currency, setCurrency] = useState('INR');
  const [statementFor, setStatementFor] = useState(null); // supplier name

  const load = async () => {
    try {
      const [pu, pa] = await Promise.all([getAllPurchases(), getAllSupplierPayments()]);
      setPurchases(pu); setPayments(pa);
    } catch { toast('Failed to load supplier data', 'error'); }
  };

  useEffect(() => {
    load();
    getProfile().then(p => { if (p?.country) setCurrency(getCountryConfig(p.country).currency); }).catch(() => {});
  }, []);

  // Build per-supplier ledger: billed (sum of purchases), paid (sum of
  // payments), outstanding = billed - paid.
  const suppliers = useMemo(() => {
    const map = {};
    const key = (n) => (n || 'Unknown').trim();
    for (const p of purchases) {
      const k = key(p.supplierName);
      if (!map[k]) map[k] = { name: k, billed: 0, paid: 0, bills: 0, payCount: 0 };
      map[k].billed += purchaseTotal(p);
      map[k].bills += 1;
    }
    for (const pay of payments) {
      const k = key(pay.supplierName);
      if (!map[k]) map[k] = { name: k, billed: 0, paid: 0, bills: 0, payCount: 0 };
      map[k].paid += Number(pay.amount) || 0;
      map[k].payCount += 1;
    }
    return Object.values(map)
      .map(s => ({ ...s, outstanding: s.billed - s.paid }))
      .sort((a, b) => b.outstanding - a.outstanding);
  }, [purchases, payments]);

  const filteredSuppliers = search.trim()
    ? suppliers.filter(s => s.name.toLowerCase().includes(search.toLowerCase()))
    : suppliers;

  const totals = useMemo(() => suppliers.reduce((acc, s) => ({
    billed: acc.billed + s.billed, paid: acc.paid + s.paid, outstanding: acc.outstanding + s.outstanding,
  }), { billed: 0, paid: 0, outstanding: 0 }), [suppliers]);

  const knownSupplierNames = useMemo(
    () => Array.from(new Set(purchases.map(p => (p.supplierName || '').trim()).filter(Boolean))).sort(),
    [purchases]
  );

  const openForm = (supplierName = '') => {
    setForm({ ...emptyForm, supplierName });
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!form.supplierName.trim()) { toast('Supplier name is required', 'warning'); return; }
    if (!form.amount || Number(form.amount) <= 0) { toast('Enter a payment amount greater than 0', 'warning'); return; }
    try {
      await saveSupplierPayment({
        date: form.date, supplierName: form.supplierName.trim(),
        amount: Number(form.amount), mode: form.mode,
        reference: form.reference.trim(), note: form.note.trim(),
        createdAt: new Date().toISOString(),
      });
      toast('Payment recorded', 'success');
      setShowForm(false);
      load();
    } catch { toast('Failed to save payment', 'error'); }
  };

  const handleDelete = async (id) => {
    if (!(await confirm({ description: 'Delete this payment record?', confirmText: 'Delete', variant: 'destructive' }))) return;
    try { await deleteSupplierPayment(id); toast('Payment deleted', 'success'); load(); }
    catch { toast('Failed to delete', 'error'); }
  };

  // Chronological Dr/Cr statement PDF for one supplier.
  const generateStatement = async (supplierName) => {
    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ unit: 'mm', format: 'a4' });
      const profile = await getProfile().catch(() => ({}));
      const rows = [];
      for (const p of purchases.filter(x => (x.supplierName || 'Unknown').trim() === supplierName)) {
        rows.push({ date: p.date, particulars: `Purchase ${p.invoiceNumber || p.id}`, debit: purchaseTotal(p), credit: 0 });
      }
      for (const pay of payments.filter(x => (x.supplierName || 'Unknown').trim() === supplierName)) {
        rows.push({ date: pay.date, particulars: `Payment${pay.reference ? ' · ' + pay.reference : ''} (${pay.mode})`, debit: 0, credit: Number(pay.amount) || 0 });
      }
      rows.sort((a, b) => new Date(a.date) - new Date(b.date));

      let y = 18;
      doc.setFontSize(15); doc.text(profile?.businessName || 'Supplier Statement', 14, y); y += 7;
      doc.setFontSize(11); doc.text(`Supplier Statement — ${supplierName}`, 14, y); y += 6;
      doc.setFontSize(9); doc.setTextColor(120);
      doc.text(`Generated ${new Date().toLocaleDateString('en-IN')}`, 14, y); y += 8;
      doc.setTextColor(0);

      doc.setFontSize(9); doc.setFont(undefined, 'bold');
      doc.text('Date', 14, y); doc.text('Particulars', 40, y);
      doc.text('Debit', 150, y, { align: 'right' }); doc.text('Credit', 175, y, { align: 'right' });
      doc.text('Balance', 196, y, { align: 'right' }); y += 2;
      doc.line(14, y, 196, y); y += 5;
      doc.setFont(undefined, 'normal');

      let bal = 0;
      const money = (n) => formatCurrency(n, currency);
      for (const r of rows) {
        bal += r.debit - r.credit;
        if (y > 275) { doc.addPage(); y = 20; }
        doc.text(String(r.date || ''), 14, y);
        doc.text(String(r.particulars).slice(0, 60), 40, y);
        doc.text(r.debit ? money(r.debit) : '-', 150, y, { align: 'right' });
        doc.text(r.credit ? money(r.credit) : '-', 175, y, { align: 'right' });
        doc.text(money(bal), 196, y, { align: 'right' });
        y += 6;
      }
      y += 2; doc.line(14, y, 196, y); y += 6;
      doc.setFont(undefined, 'bold');
      doc.text(`Closing balance (payable): ${money(bal)}`, 196, y, { align: 'right' });

      doc.save(`Statement-${supplierName.replace(/[^a-z0-9]+/gi, '_')}.pdf`);
      toast('Statement downloaded', 'success');
    } catch { toast('Failed to generate statement', 'error'); }
  };

  const supplierPaymentsList = statementFor
    ? payments.filter(p => (p.supplierName || 'Unknown').trim() === statementFor)
    : payments;

  return (
    <div className="dashboard-container">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Supplier Payments</h1>
          <p className="text-sm text-muted-foreground">Track what you owe each supplier and record payments against their bills.</p>
        </div>
        <Button onClick={() => openForm()}><Plus className="size-4" /> Record Payment</Button>
      </div>

      {/* Summary */}
      <div className="grid gap-3 sm:grid-cols-3 mb-4">
        <Card><CardContent className="pt-5">
          <p className="text-xs text-muted-foreground">Total Purchased</p>
          <p className="text-xl font-semibold">{formatCurrency(totals.billed, currency)}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-5">
          <p className="text-xs text-muted-foreground">Total Paid</p>
          <p className="text-xl font-semibold text-emerald-600">{formatCurrency(totals.paid, currency)}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-5">
          <p className="text-xs text-muted-foreground">Outstanding Payable</p>
          <p className="text-xl font-semibold text-red-600">{formatCurrency(totals.outstanding, currency)}</p>
        </CardContent></Card>
      </div>

      {/* Per-supplier ledger */}
      <Card className="mb-4">
        <CardHeader className="pb-3 flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">Suppliers</CardTitle>
          <div className="relative w-56">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search supplier…" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </CardHeader>
        <CardContent>
          {filteredSuppliers.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-10 text-muted-foreground">
              <HandCoins className="size-10" />
              <p>No supplier activity yet. Add purchase bills, then record payments here.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Supplier</TableHead>
                    <TableHead className="text-right">Purchased</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredSuppliers.map(s => (
                    <TableRow key={s.name}>
                      <TableCell className="font-medium">
                        {s.name}
                        <span className="block text-xs text-muted-foreground">{s.bills} bill{s.bills !== 1 ? 's' : ''} · {s.payCount} payment{s.payCount !== 1 ? 's' : ''}</span>
                      </TableCell>
                      <TableCell className="text-right">{formatCurrency(s.billed, currency)}</TableCell>
                      <TableCell className="text-right text-emerald-600">{formatCurrency(s.paid, currency)}</TableCell>
                      <TableCell className="text-right">
                        <Badge variant="secondary" className={s.outstanding > 0.5 ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'}>
                          {formatCurrency(s.outstanding, currency)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button variant="outline" size="sm" onClick={() => openForm(s.name)}>Pay</Button>
                          <Button variant="ghost" size="icon" className="size-8" title="Statement (PDF)" onClick={() => generateStatement(s.name)}>
                            <FileText className="size-4" />
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setStatementFor(statementFor === s.name ? null : s.name)}>
                            {statementFor === s.name ? 'Hide' : 'Payments'}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Payments log */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {statementFor ? `Payments — ${statementFor}` : 'All Payments'}
            {statementFor && <Button variant="link" className="ml-2 h-auto p-0 text-xs" onClick={() => setStatementFor(null)}>show all</Button>}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {supplierPaymentsList.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No payments recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead><TableHead>Supplier</TableHead><TableHead>Mode</TableHead>
                    <TableHead>Reference</TableHead><TableHead className="text-right">Amount</TableHead><TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {supplierPaymentsList.map(p => (
                    <TableRow key={p.id}>
                      <TableCell>{p.date}</TableCell>
                      <TableCell className="font-medium">{p.supplierName}</TableCell>
                      <TableCell className="text-muted-foreground">{p.mode}</TableCell>
                      <TableCell className="text-muted-foreground">{p.reference || '-'}{p.note ? <span className="block text-xs">{p.note}</span> : null}</TableCell>
                      <TableCell className="text-right font-medium">{formatCurrency(Number(p.amount) || 0, currency)}</TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" className="size-8 text-red-600" onClick={() => handleDelete(p.id)} title="Delete">
                          <Trash2 className="size-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Record payment dialog */}
      <Dialog open={showForm} onOpenChange={o => { if (!o) setShowForm(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Record Supplier Payment</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Label className="mb-1.5 block">Supplier / Manufacturer *</Label>
              <Input list="supplier-names" value={form.supplierName}
                onChange={e => setForm(f => ({ ...f, supplierName: e.target.value }))}
                placeholder="Type or pick a supplier" />
              <datalist id="supplier-names">
                {knownSupplierNames.map(n => <option key={n} value={n} />)}
              </datalist>
            </div>
            <div>
              <Label className="mb-1.5 block">Date</Label>
              <DatePicker value={form.date} onChange={v => setForm(f => ({ ...f, date: v }))} />
            </div>
            <div>
              <Label className="mb-1.5 block">Amount *</Label>
              <Input type="number" min="0" step="any" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} placeholder="0.00" />
            </div>
            <div>
              <Label className="mb-1.5 block">Mode</Label>
              <Select value={form.mode} onValueChange={v => setForm(f => ({ ...f, mode: v }))}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{PAYMENT_MODES.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block">Reference / Txn No</Label>
              <Input value={form.reference} onChange={e => setForm(f => ({ ...f, reference: e.target.value }))} placeholder="UTR / cheque no" />
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Note (optional)</Label>
              <Input value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} placeholder="e.g. against invoice #123" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button onClick={handleSave}><Plus className="size-4" /> Save Payment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
