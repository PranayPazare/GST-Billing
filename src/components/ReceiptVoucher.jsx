import { useState, useEffect, useRef } from 'react';
import { Receipt, Plus, Trash2, Search, Printer, Pencil } from 'lucide-react';
import { getAllReceipts, saveReceipt, deleteReceipt, getAllBills, getProfile, getNextInvoiceNumber, saveBill } from '../store';
import { formatCurrency, numberToWords } from '../utils';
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

const emptyForm = {
  date: new Date().toISOString().split('T')[0],
  receiptNo: '',
  clientName: '',
  clientAddress: '',
  amount: '',
  paymentMode: 'Bank Transfer',
  referenceNo: '',
  againstInvoice: '',
  note: '',
};

export default function ReceiptVoucher() {
  const [receipts, setReceipts] = useState([]);
  const [bills, setBills] = useState([]);
  const [profile, setProfile] = useState({});
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [previewReceipt, setPreviewReceipt] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const receiptRef = useRef(null);

  const loadData = async () => {
    try {
      const [recs, bls, prof] = await Promise.all([getAllReceipts(), getAllBills(), getProfile()]);
      setReceipts(recs);
      setBills(bls);
      setProfile(prof);
    } catch {
      toast('Failed to load data', 'error');
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Peek at the next receipt number using the SAME atomic counter that
  // invoice numbers use. Pre-v1.6.8 this counted `receipts.length + 1`
  // which raced under concurrent saves + two tabs.
  const getNextReceiptNo = async () => {
    try {
      return await getNextInvoiceNumber('RCP', { peek: true });
    } catch {
      // Fallback preserves old behaviour if server is offline mid-mount
      const count = receipts.length + 1;
      const now = new Date();
      const fy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
      return `RCP/${fy}-${String(fy + 1).slice(-2)}/${String(count).padStart(4, '0')}`;
    }
  };

  const filtered = search.trim()
    ? receipts.filter(r =>
        (r.clientName || '').toLowerCase().includes(search.toLowerCase()) ||
        (r.receiptNo || '').toLowerCase().includes(search.toLowerCase()))
    : receipts;

  const openAdd = async () => {
    const receiptNo = await getNextReceiptNo();
    setForm({ ...emptyForm, receiptNo });
    setEditingId(null);
    setShowForm(true);
  };

  // v1.10.16 — reported: "here also add edit option" — the Payment Receipts
  // list only had Print + Delete. Delete + re-create lost the original
  // receipt number and the paid-against linkage. Now Edit opens the same
  // form pre-filled with the receipt fields; save re-POSTs with the same
  // id so the server upserts in place.
  const openEdit = (rcp) => {
    setForm({
      date: rcp.date || new Date().toISOString().split('T')[0],
      receiptNo: rcp.receiptNo || '',
      clientName: rcp.clientName || '',
      clientAddress: rcp.clientAddress || '',
      amount: String(rcp.amount ?? ''),
      paymentMode: rcp.paymentMode || 'Bank Transfer',
      referenceNo: rcp.referenceNo || '',
      againstInvoice: rcp.againstInvoice || '',
      note: rcp.note || '',
    });
    setEditingId(rcp.id);
    setShowForm(true);
  };

  const closeForm = () => { setShowForm(false); setForm({ ...emptyForm }); setEditingId(null); };

  const updateField = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

  const selectInvoice = (bill) => {
    setForm(prev => ({
      ...prev,
      clientName: bill.clientName || '',
      clientAddress: bill.data?.client?.address || '',
      // v1.10.23 — clamp negative (overpaid) to 0 so the new-receipt
      // amount input doesn't start pre-filled with a negative number.
      amount: String(Math.max(0, bill.totalAmount - (bill.paidAmount || 0))),
      againstInvoice: bill.invoiceNumber || '',
    }));
  };

  const handleSave = async () => {
    if (!form.clientName.trim()) { toast('Client name required', 'warning'); return; }
    if (!form.amount || parseFloat(form.amount) <= 0) { toast('Enter valid amount', 'warning'); return; }
    try {
      // v1.10.16 — Edit mode preserves the original receipt number and id so
      // the server upserts in place. Only new receipts reserve a fresh
      // atomic number from the RCP counter.
      let receiptNo = form.receiptNo;
      if (!editingId) {
        try {
          receiptNo = await getNextInvoiceNumber('RCP');
        } catch { /* fall back to peeked number */ }
      }

      const receipt = {
        ...form,
        receiptNo,
        amount: parseFloat(form.amount),
      };
      if (editingId) receipt.id = editingId;
      await saveReceipt(receipt);

      // P1 #19: propagate the payment to the linked invoice so the Dashboard
      // shows the invoice as paid/partial and doesn't require the user to
      // double-record via the payment modal. If no invoice link, skip
      // silently — receipts against ad-hoc payments (advances, deposits)
      // aren't tied to any bill.
      // v1.10.16 — Edit mode: find the previously-propagated payment record
      // in the linked bill (matched by receiptNo) and update it in place
      // instead of appending. Prevents double-counting when a receipt is
      // edited. If the linked invoice was changed, we remove the old
      // propagation and add a fresh one to the new invoice.
      const modeMap = { 'Bank Transfer': 'bank-transfer', 'UPI': 'upi', 'Cash': 'cash', 'Cheque': 'cheque', 'Card': 'card', 'Other': 'other' };
      const paidAmount = parseFloat(form.amount);
      const stripReceiptFromBill = async (bill) => {
        if (!bill) return;
        const priorPayments = bill.payments || [];
        const kept = priorPayments.filter(p => p.receiptNo !== receiptNo);
        if (kept.length === priorPayments.length) return;
        const newTotal = kept.reduce((s, p) => s + (Number(p.amount) || 0), 0);
        const nextStatus = newTotal >= (Number(bill.totalAmount) || 0) ? 'paid' : (newTotal > 0 ? 'partial' : 'unpaid');
        await saveBill({ ...bill, paidAmount: newTotal, status: nextStatus, payments: kept }, { overwrite: true });
      };
      // If editing and the linked invoice changed (or was removed), scrub
      // the old link first.
      if (editingId) {
        try {
          const original = receipts.find(r => r.id === editingId);
          const oldRef = original?.againstInvoice?.trim();
          const newRef = form.againstInvoice?.trim();
          if (oldRef && oldRef !== newRef) {
            const oldBill = bills.find(b => b.invoiceNumber === oldRef || b.id === oldRef);
            await stripReceiptFromBill(oldBill);
          }
        } catch { /* non-fatal */ }
      }
      if (form.againstInvoice && form.againstInvoice.trim()) {
        try {
          const bill = bills.find(b => b.invoiceNumber === form.againstInvoice.trim() || b.id === form.againstInvoice.trim());
          if (bill) {
            const priorPayments = bill.payments || [];
            const priorIdx = priorPayments.findIndex(p => p.receiptNo === receiptNo);
            const nextEntry = {
              amount: paidAmount,
              date: form.date,
              mode: modeMap[form.paymentMode] || 'other',
              note: `Receipt ${receiptNo}${form.referenceNo ? ' · ref ' + form.referenceNo : ''}`,
              recordedAt: priorIdx >= 0 ? priorPayments[priorIdx].recordedAt : new Date().toISOString(),
              receiptNo,
            };
            const nextPayments = priorIdx >= 0
              ? priorPayments.map((p, i) => i === priorIdx ? nextEntry : p)
              : [...priorPayments, nextEntry];
            const newTotal = nextPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
            const nextStatus = newTotal >= (Number(bill.totalAmount) || 0) ? 'paid' : (newTotal > 0 ? 'partial' : 'unpaid');
            await saveBill({ ...bill, paidAmount: newTotal, status: nextStatus, payments: nextPayments }, { overwrite: true });
          }
        } catch { /* non-fatal: receipt is saved; user can manually update the bill */ }
      }

      toast('Receipt saved', 'success');
      closeForm();
      loadData();
    } catch {
      toast('Failed to save', 'error');
    }
  };

  const handleDelete = async (id) => {
    if (await confirm({ description: 'Delete this receipt?', confirmText: 'Delete', variant: 'destructive' })) {
      try { await deleteReceipt(id); toast('Deleted', 'success'); loadData(); }
      catch { toast('Failed to delete', 'error'); }
    }
  };

  const printReceipt = (receipt) => {
    setPreviewReceipt(receipt);
    setTimeout(() => {
      const el = receiptRef.current;
      if (!el) return;
      const printWindow = window.open('', '_blank');
      printWindow.document.write(`
        <html><head><title>Receipt ${receipt.receiptNo}</title>
        <style>
          body { font-family: 'Inter', Arial, sans-serif; margin: 0; padding: 2rem; color: #1a1a2e; }
          .receipt-box { max-width: 600px; margin: 0 auto; border: 2px solid #e2e8f0; border-radius: 8px; padding: 2rem; }
          .receipt-header { text-align: center; margin-bottom: 1.5rem; border-bottom: 2px solid #e2e8f0; padding-bottom: 1rem; }
          .receipt-title { font-size: 1.5rem; font-weight: 800; color: #0f172a; margin: 0; }
          .receipt-subtitle { font-size: 0.8rem; color: #64748b; margin: 0.25rem 0 0; }
          .receipt-row { display: flex; justify-content: space-between; padding: 0.5rem 0; font-size: 0.9rem; border-bottom: 1px solid #f1f5f9; }
          .receipt-label { color: #64748b; font-weight: 500; }
          .receipt-value { color: #1e293b; font-weight: 600; }
          .receipt-amount { font-size: 1.5rem; font-weight: 800; color: #1e40af; text-align: center; margin: 1.5rem 0; padding: 1rem; background: #eff6ff; border-radius: 8px; }
          .receipt-words { font-size: 0.85rem; color: #334155; font-style: italic; text-align: center; margin-bottom: 1.5rem; }
          .receipt-footer { display: flex; justify-content: space-between; margin-top: 3rem; padding-top: 1rem; }
          .receipt-sig { text-align: center; }
          .receipt-sig-line { width: 180px; border-bottom: 1.5px solid #1e293b; margin-bottom: 0.25rem; }
          .receipt-sig-label { font-size: 0.75rem; color: #64748b; }
          .business-name { font-size: 1.1rem; font-weight: 700; margin-bottom: 0.25rem; }
          .business-details { font-size: 0.75rem; color: #64748b; }
          @media print { body { margin: 0; } .receipt-box { border: none; } }
        </style></head><body>
        ${el.innerHTML}
        <script>window.print(); window.close();</script>
        </body></html>
      `);
      printWindow.document.close();
      setPreviewReceipt(null);
    }, 100);
  };

  const unpaidBills = bills.filter(b => b.status !== 'paid');

  return (
    <div className="dashboard-container">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Receipts</h1>
          <p className="text-sm text-muted-foreground">Generate payment receipts for clients</p>
        </div>
        <Button onClick={openAdd}><Plus className="size-4" /> New Receipt</Button>
      </div>

      {/* Add/Edit Modal */}
      <Dialog open={showForm} onOpenChange={o => { if (!o) closeForm(); }}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit Payment Receipt' : 'New Payment Receipt'}</DialogTitle>
          </DialogHeader>

          {/* Quick select from unpaid invoices */}
          {unpaidBills.length > 0 && !form.againstInvoice && (
            <div>
              <Label className="mb-1.5 block">Quick Select — Unpaid Invoices</Label>
              <div className="client-picker" style={{ maxHeight: '150px' }}>
                {unpaidBills.slice(0, 10).map(bill => (
                  <button key={bill.id} className="client-picker-item" onClick={() => selectInvoice(bill)}>
                    <div>
                      <strong>{bill.clientName}</strong>
                      <span className="ml-2 text-xs text-muted-foreground">{bill.invoiceNumber}</span>
                    </div>
                    {/* v1.10.23 — hide the outstanding chip on overpaid
                        bills (they don't need another receipt). */}
                    {(bill.totalAmount - (bill.paidAmount || 0)) > 0.005 && (
                      <span style={{ fontWeight: 600 }}>{formatCurrency(bill.totalAmount - (bill.paidAmount || 0))}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="mb-1.5 block">Receipt No</Label>
              <Input type="text" value={form.receiptNo} onChange={e => updateField('receiptNo', e.target.value)} />
            </div>
            <div>
              <Label className="mb-1.5 block">Date</Label>
              <DatePicker value={form.date} onChange={v => updateField('date', v)} />
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Received From (Client Name) *</Label>
              <Input type="text" value={form.clientName} onChange={e => updateField('clientName', e.target.value)} />
            </div>
            <div>
              <Label className="mb-1.5 block">Amount *</Label>
              <Input type="number" value={form.amount} onChange={e => updateField('amount', e.target.value)} min="0" />
            </div>
            <div>
              <Label className="mb-1.5 block">Payment Mode</Label>
              <Select value={form.paymentMode} onValueChange={v => updateField('paymentMode', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_MODES.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block">Reference / Transaction No</Label>
              <Input type="text" value={form.referenceNo} onChange={e => updateField('referenceNo', e.target.value)} />
            </div>
            <div>
              <Label className="mb-1.5 block">Against Invoice</Label>
              <Input type="text" value={form.againstInvoice} onChange={e => updateField('againstInvoice', e.target.value)} placeholder="e.g. INV/2025-26/0001" />
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Note (optional)</Label>
              <Input type="text" value={form.note} onChange={e => updateField('note', e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeForm}>Cancel</Button>
            <Button onClick={handleSave}>Save Receipt</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hidden receipt for printing */}
      {previewReceipt && (
        <div style={{ position: 'absolute', left: '-9999px' }} ref={receiptRef}>
          <div className="receipt-box">
            <div className="receipt-header">
              <p className="business-name">{profile.businessName || 'Your Business'}</p>
              <p className="business-details">{profile.address}</p>
              {profile.gstin && <p className="business-details">GSTIN: {profile.gstin}</p>}
              <h2 className="receipt-title">PAYMENT RECEIPT</h2>
            </div>
            <div className="receipt-row"><span className="receipt-label">Receipt No:</span><span className="receipt-value">{previewReceipt.receiptNo}</span></div>
            <div className="receipt-row"><span className="receipt-label">Date:</span><span className="receipt-value">{new Date(previewReceipt.date).toLocaleDateString('en-IN')}</span></div>
            <div className="receipt-row"><span className="receipt-label">Received From:</span><span className="receipt-value">{previewReceipt.clientName}</span></div>
            <div className="receipt-row"><span className="receipt-label">Payment Mode:</span><span className="receipt-value">{previewReceipt.paymentMode}</span></div>
            {previewReceipt.referenceNo && <div className="receipt-row"><span className="receipt-label">Reference No:</span><span className="receipt-value">{previewReceipt.referenceNo}</span></div>}
            {previewReceipt.againstInvoice && <div className="receipt-row"><span className="receipt-label">Against Invoice:</span><span className="receipt-value">{previewReceipt.againstInvoice}</span></div>}
            <div className="receipt-amount">{formatCurrency(previewReceipt.amount)}</div>
            <p className="receipt-words">{numberToWords(previewReceipt.amount)}</p>
            {previewReceipt.note && <p style={{ fontSize: '0.85rem', color: '#64748b' }}>Note: {previewReceipt.note}</p>}
            <div className="receipt-footer">
              <div className="receipt-sig"><div className="receipt-sig-line"></div><span className="receipt-sig-label">Received By</span></div>
              <div className="receipt-sig"><div className="receipt-sig-line"></div><span className="receipt-sig-label">Authorized Signatory</span></div>
            </div>
          </div>
        </div>
      )}

      {/* Search */}
      <Card className="mb-6">
        <CardContent className="py-4">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search receipts..." value={search}
              onChange={e => setSearch(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      {/* Receipts Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Payment Receipts</CardTitle>
        </CardHeader>
        <CardContent>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
              <Receipt className="size-12" />
              <p>{receipts.length === 0 ? 'No receipts generated yet.' : 'No receipts match your search.'}</p>
              {receipts.length === 0 && <Button onClick={openAdd}><Plus className="size-4" /> Create Receipt</Button>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[700px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Receipt No</TableHead>
                    <TableHead>Client</TableHead>
                    <TableHead>Against Invoice</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Mode</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map(rcp => (
                    <TableRow key={rcp.id}>
                      <TableCell className="text-muted-foreground">{rcp.date ? new Date(rcp.date).toLocaleDateString('en-IN') : ''}</TableCell>
                      <TableCell><Badge variant="secondary">{rcp.receiptNo}</Badge></TableCell>
                      <TableCell className="font-medium">{rcp.clientName}</TableCell>
                      <TableCell className="text-muted-foreground">{rcp.againstInvoice || '-'}</TableCell>
                      <TableCell className="text-right font-bold">{formatCurrency(rcp.amount)}</TableCell>
                      <TableCell className="text-muted-foreground">{rcp.paymentMode}</TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" className="size-7 text-blue-600" onClick={() => printReceipt(rcp)} title="Print"><Printer className="size-4" /></Button>
                          <Button variant="ghost" size="icon" className="size-7" onClick={() => openEdit(rcp)} title="Edit"><Pencil className="size-4" /></Button>
                          <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => handleDelete(rcp.id)} title="Delete"><Trash2 className="size-4" /></Button>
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
    </div>
  );
}
