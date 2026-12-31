export type ProductContentType =
  "technology" | "realEstate" | "rental" | "propertyRental" | "toys";

export type ServerImageField = "images" | "internalImages" | "posters";

export type ServerImageRecord = {
  id: string;
  url: string;
  size: number;
  type: string;
  createdAt: string;
  field: ServerImageField;
  sourcePublicId?: string;
  sourceImageId?: string;
  posterName?: string;
};

export type ProductPosterRecord = {
  id: string;
  fileName: string;
  posterName: string;
  url: string;
  publicId: string;
  version: number;
  createdAt: string;
};

export type CloudinaryProductImage = {
  id?: string;
  name?: string;
  dataUrl: string;
  size?: number;
  type?: string;
  createdAt?: string;
  publicId?: string;
  version?: number;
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
  images: CloudinaryProductImage[];
  internalImages: CloudinaryProductImage[];
  serverImages: ServerImageRecord[];
  deletedServerImageIds?: string[];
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
  images?: CloudinaryProductImage[];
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
