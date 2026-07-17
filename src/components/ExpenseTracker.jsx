import { useState, useEffect } from 'react';
import { Wallet, Plus, Edit3, Trash2, Search, X, Save, Download, Calendar } from 'lucide-react';
import { getAllExpenses, saveExpense, deleteExpense } from '../store';
import { formatCurrency, getFYOptions } from '../utils';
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

// Each category is tagged with its ITR (Income Tax Return) head so the
// v1.7.0+ ITR Filing Summary can auto-aggregate expenses under the correct
// P&L line. Users don't have to think about heads — they pick the category
// they already understand.
//   - 'business'      → deductible business expense under section 37
//   - 'depreciation'  → section 32 (asset purchases, capitalised then
//                       depreciated per Rule 5)
//   - 'salary'        → separately tracked; declared under section 40A(2)(b)
//                       for related parties
//   - 'notDeductible' → personal / drawings / capital / non-business
const EXPENSE_CATEGORIES = [
  { name: 'Office Rent',            itrHead: 'business' },
  { name: 'Utilities',              itrHead: 'business' },
  { name: 'Internet & Phone',       itrHead: 'business' },
  { name: 'Software & Tools',       itrHead: 'business' },
  { name: 'Travel',                 itrHead: 'business' },
  { name: 'Meals & Entertainment',  itrHead: 'business' },
  { name: 'Office Supplies',        itrHead: 'business' },
  { name: 'Salary & Wages',         itrHead: 'salary' },
  { name: 'Professional Fees',      itrHead: 'business' },
  { name: 'Insurance',              itrHead: 'business' },
  { name: 'Marketing & Ads',        itrHead: 'business' },
  { name: 'Raw Materials',          itrHead: 'business' },
  { name: 'Shipping & Courier',     itrHead: 'business' },
  { name: 'Repairs & Maintenance',  itrHead: 'business' },
  { name: 'Bank Charges',           itrHead: 'business' },
  { name: 'GST Paid',               itrHead: 'business' },
  { name: 'Asset Purchase',         itrHead: 'depreciation' },
  { name: 'Personal / Drawings',    itrHead: 'notDeductible' },
  { name: 'Other',                  itrHead: 'business' },
];
const CATEGORY_NAMES = EXPENSE_CATEGORIES.map(c => c.name);

const PAYMENT_MODES = ['Bank Transfer', 'UPI', 'Cash', 'Cheque', 'Card', 'Other'];

const emptyForm = {
  date: new Date().toISOString().split('T')[0],
  description: '',
  category: 'Other',
  amount: '',
  gstAmount: '',
  gstPercent: '',
  // P1 #15: interstate flag. When on, ITC on GST paid routes to IGST in
  // GSTR-3B Table 4(A) instead of splitting 50/50 into CGST + SGST. Real
  // scenario: AWS / Google / Adobe / SaaS bills from out-of-state offices.
  // Off = intrastate = supplier and buyer in the same state.
  interstate: false,
  vendorName: '',
  vendorGstin: '',
  invoiceNo: '',
  paymentMode: 'Bank Transfer',
  note: '',
};

// v1.10.6 — audit L4: local copy removed, imported from utils above.

export default function ExpenseTracker() {
  const [expenses, setExpenses] = useState([]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [fyFilter, setFyFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ ...emptyForm });

  const fyOptions = getFYOptions();

  const loadExpenses = async () => {
    try {
      setExpenses(await getAllExpenses());
    } catch {
      toast('Failed to load expenses', 'error');
    }
  };

  useEffect(() => {
    if (fyOptions[0]) setFyFilter(fyOptions[0].value);
    loadExpenses();
  }, []);

  const filtered = expenses.filter(exp => {
    if (search.trim()) {
      const q = search.toLowerCase();
      if (!(exp.description || '').toLowerCase().includes(q) &&
          !(exp.vendorName || '').toLowerCase().includes(q) &&
          !(exp.invoiceNo || '').toLowerCase().includes(q)) return false;
    }
    if (categoryFilter !== 'all' && exp.category !== categoryFilter) return false;
    if (fyFilter) {
      const fy = fyOptions.find(f => f.value === fyFilter);
      if (fy && exp.date) {
        if (exp.date < fy.from || exp.date > fy.to) return false;
      }
    }
    return true;
  });

  const totalAmount = filtered.reduce((s, e) => s + (e.amount || 0), 0);
  const totalGST = filtered.reduce((s, e) => s + (e.gstAmount || 0), 0);

  const openAdd = () => {
    setForm({ ...emptyForm });
    setEditingId(null);
    setShowForm(true);
  };

  const openEdit = (exp) => {
    setForm({
      date: exp.date || '',
      description: exp.description || '',
      category: exp.category || 'Other',
      amount: exp.amount || '',
      gstAmount: exp.gstAmount || '',
      gstPercent: exp.gstPercent || '',
      vendorName: exp.vendorName || '',
      vendorGstin: exp.vendorGstin || '',
      invoiceNo: exp.invoiceNo || '',
      paymentMode: exp.paymentMode || 'Bank Transfer',
      interstate: !!exp.interstate,
      note: exp.note || '',
    });
    setEditingId(exp.id);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm({ ...emptyForm });
  };

  const handleSave = async () => {
    if (!form.description.trim()) { toast('Description is required', 'warning'); return; }
    if (!form.amount || parseFloat(form.amount) <= 0) { toast('Enter a valid amount', 'warning'); return; }
    try {
      const expense = {
        ...(editingId ? { id: editingId } : {}),
        date: form.date,
        description: form.description.trim(),
        category: form.category,
        amount: parseFloat(form.amount),
        gstAmount: form.gstAmount ? parseFloat(form.gstAmount) : 0,
        gstPercent: form.gstPercent ? parseFloat(form.gstPercent) : 0,
        vendorName: form.vendorName.trim(),
        vendorGstin: form.vendorGstin.trim(),
        invoiceNo: form.invoiceNo.trim(),
        paymentMode: form.paymentMode,
        interstate: !!form.interstate,
        note: form.note.trim(),
      };
      await saveExpense(expense);
      toast(editingId ? 'Expense updated' : 'Expense added', 'success');
      closeForm();
      loadExpenses();
    } catch {
      toast('Failed to save expense', 'error');
    }
  };

  const handleDelete = async (id) => {
    if (await confirm({ description: 'Delete this expense?', confirmText: 'Delete', variant: 'destructive' })) {
      try {
        await deleteExpense(id);
        toast('Expense deleted', 'success');
        loadExpenses();
      } catch {
        toast('Failed to delete', 'error');
      }
    }
  };

  const updateField = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

  const handleGSTCalc = (val) => {
    updateField('gstPercent', val);
    if (val && form.amount) {
      const base = parseFloat(form.amount);
      const gst = (base * parseFloat(val)) / (100 + parseFloat(val));
      updateField('gstAmount', Math.round(gst * 100) / 100);
    }
  };

  const exportCSV = () => {
    if (filtered.length === 0) { toast('No expenses to export', 'warning'); return; }
    const headers = ['Date', 'Description', 'Category', 'Amount', 'GST Amount', 'GST %', 'Vendor', 'Vendor GSTIN', 'Invoice No', 'Payment Mode', 'Note'];
    const escape = (v) => { const s = String(v ?? ''); return s.includes(',') || s.includes('"') ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = [headers.map(escape).join(',')];
    filtered.forEach(e => {
      lines.push([e.date, e.description, e.category, e.amount, e.gstAmount || 0, e.gstPercent || 0, e.vendorName, e.vendorGstin, e.invoiceNo, e.paymentMode, e.note].map(escape).join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'expenses.csv'; a.click();
    URL.revokeObjectURL(url);
    toast('Expenses CSV downloaded', 'success');
  };

  return (
    <div className="dashboard-container">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Expenses</h1>
          <p className="text-sm text-muted-foreground">Track business expenses for P&amp;L and ITC claims</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportCSV}><Download className="size-4" /> Export CSV</Button>
          <Button onClick={openAdd}><Plus className="size-4" /> Add Expense</Button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4 mb-6">
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex size-11 items-center justify-center rounded-lg bg-purple-100 text-purple-600 dark:bg-purple-950 dark:text-purple-300">
              <Wallet className="size-5" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Total Expenses</p>
              <h2 className="text-xl font-bold text-purple-600 dark:text-purple-400">{formatCurrency(totalAmount)}</h2>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex size-11 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-300">
              <Calendar className="size-5" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">GST Paid (ITC)</p>
              <h2 className="text-xl font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(totalGST)}</h2>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex size-11 items-center justify-center rounded-lg bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-300">
              <Wallet className="size-5" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Entries</p>
              <h2 className="text-xl font-bold text-foreground">{filtered.length}</h2>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card className="mb-6">
        <CardContent className="py-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search expenses..." value={search}
                onChange={e => setSearch(e.target.value)} />
            </div>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-full sm:w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {CATEGORY_NAMES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={fyFilter} onValueChange={setFyFilter}>
              <SelectTrigger className="w-full sm:w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                {fyOptions.map(fy => <SelectItem key={fy.value} value={fy.value}>{fy.label}</SelectItem>)}
              </SelectContent>
            </Select>
            {(search || categoryFilter !== 'all') && (
              <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => { setSearch(''); setCategoryFilter('all'); }}><X className="size-4" /></Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Add/Edit Modal */}
      <Dialog open={showForm} onOpenChange={o => { if (!o) closeForm(); }}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit Expense' : 'Add Expense'}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="mb-1.5 block">Date *</Label>
              <DatePicker value={form.date} onChange={v => updateField('date', v)} />
            </div>
            <div>
              <Label className="mb-1.5 block">Category</Label>
              <Select value={form.category} onValueChange={v => updateField('category', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CATEGORY_NAMES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Description *</Label>
              <Input value={form.description}
                onChange={e => updateField('description', e.target.value)} placeholder="e.g. AWS Hosting - March" />
            </div>
            <div>
              <Label className="mb-1.5 block">Amount (incl. GST) *</Label>
              <Input type="number" value={form.amount}
                onChange={e => { updateField('amount', e.target.value); if (form.gstPercent) handleGSTCalc(form.gstPercent); }}
                placeholder="0.00" min="0" />
            </div>
            <div>
              <Label className="mb-1.5 block">GST % (for ITC)</Label>
              <Input type="number" value={form.gstPercent}
                onChange={e => handleGSTCalc(e.target.value)} placeholder="18" min="0" max="28" />
              {form.gstAmount > 0 && <p className="mt-1 text-xs text-muted-foreground">GST: {formatCurrency(form.gstAmount)}</p>}
            </div>
            <div>
              <Label className="mb-1.5 block">Vendor Name</Label>
              <Input value={form.vendorName}
                onChange={e => updateField('vendorName', e.target.value)} placeholder="Optional" />
            </div>
            <div>
              <Label className="mb-1.5 block">Vendor GSTIN</Label>
              <Input value={form.vendorGstin}
                onChange={e => updateField('vendorGstin', e.target.value)} placeholder="For ITC claim" maxLength={15} />
            </div>
            <div>
              <Label className="mb-1.5 block">Invoice / Bill No</Label>
              <Input value={form.invoiceNo}
                onChange={e => updateField('invoiceNo', e.target.value)} placeholder="Optional" />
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
            <div className="col-span-2">
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input type="checkbox" checked={!!form.interstate}
                  onChange={e => updateField('interstate', e.target.checked)}
                  className="mt-0.5 size-4 accent-primary" />
                <span>
                  <strong>Inter-state expense</strong> — vendor charged IGST (different state)
                  <span className="block text-xs text-muted-foreground">
                    Routes ITC to IGST in GSTR-3B. Common: AWS / Google / Adobe / SaaS billed from an out-of-state office. Tip: check the vendor's GSTIN — first 2 digits are their state code.
                  </span>
                </span>
              </label>
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Note (optional)</Label>
              <Input value={form.note}
                onChange={e => updateField('note', e.target.value)} placeholder="Any additional note..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeForm}>Cancel</Button>
            <Button onClick={handleSave}><Save className="size-4" /> {editingId ? 'Update' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Expense Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Expense Records</CardTitle>
        </CardHeader>
        <CardContent>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
              <Wallet className="size-12" />
              <p>{expenses.length === 0 ? 'No expenses recorded yet.' : 'No expenses match your filters.'}</p>
              {expenses.length === 0 && <Button onClick={openAdd}><Plus className="size-4" /> Add Expense</Button>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Vendor</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">GST</TableHead>
                    <TableHead>Mode</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map(exp => (
                    <TableRow key={exp.id}>
                      <TableCell className="text-muted-foreground">{exp.date ? new Date(exp.date).toLocaleDateString('en-IN') : ''}</TableCell>
                      <TableCell className="font-medium">{exp.description}</TableCell>
                      <TableCell><Badge variant="secondary">{exp.category}</Badge></TableCell>
                      <TableCell className="text-muted-foreground">{exp.vendorName || '-'}</TableCell>
                      <TableCell className="text-right font-bold">{formatCurrency(exp.amount)}</TableCell>
                      <TableCell className="text-right text-muted-foreground">{exp.gstAmount ? formatCurrency(exp.gstAmount) : '-'}</TableCell>
                      <TableCell className="text-muted-foreground">{exp.paymentMode}</TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" className="size-7 text-blue-600" onClick={() => openEdit(exp)} title="Edit"><Edit3 className="size-4" /></Button>
                          <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => handleDelete(exp.id)} title="Delete"><Trash2 className="size-4" /></Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="border-t-2 font-bold hover:bg-transparent">
                    <TableCell colSpan={4}>Total</TableCell>
                    <TableCell className="text-right">{formatCurrency(totalAmount)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(totalGST)}</TableCell>
                    <TableCell colSpan={2}></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
