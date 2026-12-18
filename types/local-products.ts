export type ProductContentType =
  | "technology"
  | "realEstate"
  | "rental"
  | "propertyRental";

export type ProductImageRecord = {
  id?: string;
  assetId?: string;
  name?: string;
  dataUrl: string;
  size?: number;
  type?: string;
  createdAt?: string;
  publicId?: string;
  version?: number;
};


export type ProductPosterRecord = {
  id: string;
  assetId?: string;
  fileName: string;
  posterName: string;
  url: string;
  publicId?: string;
  version: number;
  createdAt: string;
};

export type ProductRecord = {
  _id: string;
  fullName: string;
  name: string;
  description: string;
  pin: string;
  status: string;
  price: number;
  priceText: string;
  category: string;
  categoryGroup: string;
  contentType: ProductContentType;
  realEstateComment: string;
  images: ProductImageRecord[];
  internalImages: ProductImageRecord[];
  posters: ProductPosterRecord[];
  isDone: boolean;
  doneAt: string;
  createdAt: string;
  updatedAt: string;
};

export type ProductInput = Omit<ProductRecord, "_id">;

export type AppStateRecord = {
  settings?: unknown;
};

export type BootstrapResponse = AppStateRecord & {
  products: ProductRecord[];
  legacyIdMap?: Record<string, string>;
};

export type UsedProductRecord = {
  _id: string;
  name: string;
  slug: string;
  sourceProductId?: string | null;
  description?: string;
  price?: number;
  priceText?: string;
  category?: string;
  categorySlug?: string;
  parentCategorySlug?: string | null;
  images?: ProductImageRecord[];
  status?: string;
  pin?: string;
  contentType?: string;
  createdAt?: string | Date;
  updatedAt?: string | Date;
};

export type UsedProductCategoryRecord = {
  _id: string;
  name: string;
  slug: string;
  parentSlug?: string | null;
  description?: string;
  order?: number;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  children?: UsedProductCategoryRecord[];
};
